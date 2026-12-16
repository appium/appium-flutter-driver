import {errors} from 'appium/driver.js';

import {DriverCommandTimeoutError} from '../../errors.js';
import type {Finder} from '../../finders.js';
import type {CommandContext} from '../call.js';
import {finderArg, optionalTimeoutArg, optionsArg} from './args.js';

/** Longest wait of a timer in Node. */
const MAX_TIMER_MS = 2_147_483_647;
/** How long each look for the item lasts; the list may still be moving. */
const PROBE_MS = 300;
/** The reply to a look at the item may take this much longer than the look. */
const REPLY_GRACE_MS = 1000;
/** A gesture may take this much longer than its duration to be answered; then the next look comes. */
const GESTURE_GRACE_MS = 3000;
/** Without a `waitTimeoutMilliseconds`, `scrollUntil*` gives up after this long. */
const DEFAULT_WAIT_TIMEOUT_MS = 60_000;

/** The gesture of one `scrollUntil*` step. */
interface Gesture {
  dx: number;
  dy: number;
  durationMilliseconds: number;
  frequency: number;
}

/** Scroll scripts on a finder. */
export const scrollCommands = {
  scroll: (ctx: CommandContext, [finder, options]: unknown[]) => {
    const {dx, dy, durationMilliseconds, frequency = 60} = optionsArg(options);
    if (![dx, dy, durationMilliseconds, frequency].every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw new errors.InvalidArgumentError('dx, dy, durationMilliseconds and frequency must be numbers');
    }
    return scrollBy(ctx, finderArg(finder), {
      dx: dx as number,
      dy: dy as number,
      durationMilliseconds: durationMilliseconds as number,
      frequency: frequency as number,
    });
  },
  scrollIntoView: (ctx: CommandContext, [finder, options]: unknown[]) => {
    const {alignment = 0, timeout} = optionsArg(options);
    return scrollIntoView(ctx, finderArg(finder), alignmentArg(alignment), optionalTimeoutArg(timeout));
  },
  scrollUntilVisible: (ctx: CommandContext, args: unknown[]) => scrollUntil(ctx, 'waitFor', args),
  scrollUntilTapable: (ctx: CommandContext, args: unknown[]) => scrollUntil(ctx, 'waitForTappable', args),
};

/**
 * `flutter:scrollUntilVisible` and `scrollUntilTapable`: drags the scrollable until the item is built (and tappable),
 * then scrolls it into view. Every step runs alone and within the deadline: a look at the item, then one gesture.
 * A gesture queued behind a moving list, or a reply that never comes, cannot hold the command past its timeout.
 * @param ctx The session the gestures run in.
 * @param until The condition that ends the scrolling.
 * @param args The scrollable and the options `item`, `alignment`, `dxScroll`, `dyScroll`, `durationMilliseconds`
 * (default 100), `frequency` (default 60) and `waitTimeoutMilliseconds` (default 60000).
 */
async function scrollUntil(
  ctx: CommandContext,
  until: 'waitFor' | 'waitForTappable',
  [scrollable, options]: unknown[],
): Promise<unknown> {
  const list = finderArg(scrollable);
  const {
    item,
    alignment = 0,
    dxScroll = 0,
    dyScroll = 0,
    durationMilliseconds = 100,
    frequency = 60,
  } = optionsArg(options);
  const budget =
    optionalTimeoutArg(optionsArg(options).waitTimeoutMilliseconds, 'waitTimeoutMilliseconds') ??
    DEFAULT_WAIT_TIMEOUT_MS;
  if (!Number.isSafeInteger(budget) || budget > MAX_TIMER_MS) {
    throw new errors.InvalidArgumentError(`waitTimeoutMilliseconds must be an integer between 0 and ${MAX_TIMER_MS}`);
  }
  if (typeof dxScroll !== 'number' || typeof dyScroll !== 'number' || (dxScroll === 0 && dyScroll === 0)) {
    throw new errors.InvalidArgumentError('dxScroll and dyScroll must be numbers, and one of them nonzero');
  }
  const gesture = checkedGesture({
    dx: dxScroll,
    dy: dyScroll,
    durationMilliseconds: durationMilliseconds as number,
    frequency: frequency as number,
  });
  const target = finderArg(item);
  const align = alignmentArg(alignment);

  const deadline = Date.now() + budget;
  const left = (): number => {
    const ms = Math.ceil(deadline - Date.now());
    if (ms <= 0) {
      throw new errors.TimeoutError(`Stop scrolling as timeout ${budget} ms`);
    }
    return ms;
  };
  while (!(await isFound(ctx, until, target, left()))) {
    const ms = left();
    if (ms <= gesture.durationMilliseconds) {
      throw new errors.TimeoutError(`Stop scrolling as timeout ${budget} ms`);
    }
    // A gesture that stalls must leave time for another look, which may find the item
    const step = Math.min(ms, gesture.durationMilliseconds + GESTURE_GRACE_MS);
    try {
      await within(step, scrollBy(ctx, list, gesture, step));
    } catch (err) {
      // A list that stays busy for the whole step is not an error: look again until the deadline
      if (!(err instanceof DriverCommandTimeoutError)) {
        throw err;
      }
    }
  }
  const ms = left();
  try {
    return await within(ms, scrollIntoView(ctx, target, align, ms));
  } catch (err) {
    throw err instanceof DriverCommandTimeoutError
      ? new errors.TimeoutError(`Stop scrolling as timeout ${budget} ms`)
      : err;
  }
}

/**
 * Looks for the item once: it takes {@link PROBE_MS} at most, and the reply gets a short grace.
 * @param ctx The session to look in.
 * @param until The condition to look for.
 * @param item The item.
 * @param left ms left of the command's timeout.
 * @returns Whether the condition holds; a probe that gets no reply counts as no.
 */
async function isFound(
  ctx: CommandContext,
  until: 'waitFor' | 'waitForTappable',
  item: Finder,
  left: number,
): Promise<boolean> {
  const probe = Math.min(PROBE_MS, left);
  try {
    await within(Math.min(left, probe + REPLY_GRACE_MS), ctx.command(until, {finder: item, timeout: probe}));
    return true;
  } catch (err) {
    if (err instanceof DriverCommandTimeoutError) {
      return false;
    }
    throw err;
  }
}

function scrollBy(ctx: CommandContext, finder: Finder, gesture: Gesture, timeout?: number): Promise<unknown> {
  const {dx, dy, durationMilliseconds, frequency} = checkedGesture(gesture);
  if (dx === 0 && dy === 0) {
    throw new errors.InvalidArgumentError('At least one of dx and dy must be nonzero');
  }
  return ctx.command('scroll', {
    finder,
    // The extension takes microseconds
    args: {dx, dy, duration: durationMilliseconds * 1000, frequency},
    timeout,
    duration: durationMilliseconds,
  });
}

function scrollIntoView(ctx: CommandContext, finder: Finder, alignment: number, timeout?: number): Promise<unknown> {
  return ctx.command('scrollIntoView', {finder, args: {alignment}, timeout});
}

function checkedGesture(gesture: Gesture): Gesture {
  const {durationMilliseconds, frequency} = gesture;
  if (
    typeof durationMilliseconds !== 'number' ||
    !Number.isFinite(durationMilliseconds) ||
    durationMilliseconds < 0 ||
    typeof frequency !== 'number' ||
    !Number.isFinite(frequency) ||
    frequency <= 0
  ) {
    throw new errors.InvalidArgumentError(
      'durationMilliseconds must be finite and non-negative, and frequency must be finite and positive',
    );
  }
  return gesture;
}

function alignmentArg(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new errors.InvalidArgumentError('alignment must be a number');
  }
  return value;
}

/** Waits for `work`, but not longer than `ms`: a reply that never comes ends the step with a timeout error. */
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new DriverCommandTimeoutError('scroll', `No reply within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}
