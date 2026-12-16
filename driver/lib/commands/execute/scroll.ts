import {setTimeout as delay} from 'node:timers/promises';

import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../../driver-host.js';
import {decode} from '../../sessions/base64url.js';
import type {DesktopChromium} from '../../sessions/desktop-chromium.js';
import {waitFor, waitForTappable} from './wait.js';

const MAX_TIMER_MS = 2_147_483_647;

export const scroll = async (
  self: FlutterDriverHost,
  elementBase64: string,
  opts: {
    dx: number;
    dy: number;
    durationMilliseconds: number;
    frequency?: number;
  },
  timeout?: number,
) => {
  const {dx, dy, durationMilliseconds, frequency = 60} = opts;

  if (
    typeof dx !== `number` ||
    typeof dy !== `number` ||
    typeof durationMilliseconds !== `number` ||
    typeof frequency !== `number`
  ) {
    throw new errors.InvalidArgumentError('dx, dy, durationMilliseconds and frequency must be numbers');
  }

  if (dx === 0 && dy === 0) {
    throw new errors.InvalidArgumentError('At least one of dx and dy must be nonzero');
  }

  return await self._executeElementCommand(
    `scroll`,
    elementBase64,
    {
      dx,
      dy,
      // 'scroll' expects microseconds
      // https://github.com/flutter/flutter/blob/master/packages/flutter_driver/lib/src/common/gesture.dart#L33-L38
      duration: durationMilliseconds * 1000,
      frequency,
      ...(timeout === undefined ? {} : {timeout}),
    },
    timeout,
  );
};

export const longTap = async (
  self: FlutterDriverHost,
  elementBase64: string,
  options: {
    durationMilliseconds?: number;
    frequency?: number;
  } = {},
) => {
  const {durationMilliseconds = 1000, frequency = 60} = options;

  if (typeof durationMilliseconds !== 'number' || typeof frequency !== 'number') {
    throw new errors.InvalidArgumentError('durationMilliseconds and frequency must be numbers');
  }

  return await self._executeElementCommand('scroll', elementBase64, {
    dx: 0,
    dy: 0,
    duration: durationMilliseconds * 1000,
    frequency,
  });
};

interface ScrollUntilOptions {
  item: string;
  alignment?: number;
  dxScroll?: number;
  dyScroll?: number;
  durationMilliseconds?: number;
  frequency?: number;
  waitTimeoutMilliseconds?: number;
}

function parseScrollUntilOptions(opts: ScrollUntilOptions) {
  const {
    item,
    alignment = 0,
    dxScroll = 0,
    dyScroll = 0,
    durationMilliseconds = 100,
    frequency,
    waitTimeoutMilliseconds: timeout,
  } = opts;
  if (
    typeof alignment !== 'number' ||
    typeof dxScroll !== 'number' ||
    typeof dyScroll !== 'number' ||
    (dxScroll === 0 && dyScroll === 0)
  ) {
    throw new errors.InvalidArgumentError(
      'alignment, dxScroll and dyScroll must be numbers, and at least one scroll delta must be nonzero',
    );
  }
  if (typeof durationMilliseconds !== 'number' || (frequency !== undefined && typeof frequency !== 'number')) {
    throw new errors.InvalidArgumentError('durationMilliseconds and frequency must be numbers');
  }
  if (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout < 0 || timeout > MAX_TIMER_MS)) {
    throw new errors.InvalidArgumentError(`waitTimeoutMilliseconds must be an integer between 0 and ${MAX_TIMER_MS}`);
  }
  const gesture = {dx: dxScroll, dy: dyScroll, durationMilliseconds, frequency};
  return {item, alignment, gesture, timeout};
}

function createScrollDeadline(timeout?: number) {
  const deadline = timeout === undefined ? Infinity : performance.now() + timeout;
  const timeoutError = () => new errors.TimeoutError(`Stop scrolling as timeout ${timeout} ms`);
  const remainingMs = () => {
    if (timeout === undefined) {
      return undefined;
    }
    const ms = Math.ceil(deadline - performance.now());
    if (ms <= 0) {
      throw timeoutError();
    }
    return ms;
  };
  // The VM normally enforces the timeout itself. Bound the caller's wait even
  // when the socket stays connected without delivering a reply.
  const waitForReply = async <T>(operation: Promise<T>, ms?: number): Promise<T> => {
    if (ms === undefined) {
      return operation;
    }
    let timer: NodeJS.Timeout | undefined;
    const expiry = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(timeoutError()), ms);
    });
    try {
      return await Promise.race([operation, expiry]);
    } finally {
      clearTimeout(timer);
    }
  };
  return {remainingMs, waitForReply};
}

async function scrollUntilInBrowser(
  browser: DesktopChromium,
  command: 'waitFor' | 'waitForTappable',
  center: {dx: number; dy: number},
  {item, dxScroll = 0, dyScroll = 0, durationMilliseconds: duration = 100, frequency = 60}: ScrollUntilOptions,
  remainingMs: () => number | undefined,
) {
  if (!Number.isFinite(duration) || duration < 0 || !Number.isFinite(frequency) || frequency <= 0) {
    throw new errors.InvalidArgumentError('Scroll duration must be non-negative and frequency must be positive');
  }
  const viewport = await browser.viewportSize();
  if (!Array.isArray(viewport)) {
    throw new Error('The browser did not return the viewport dimensions');
  }
  const clamp = (coordinate: number, size: number) => Math.max(0, Math.min(size - 1, Math.round(coordinate)));
  const x = clamp(center.dx, viewport[0]);
  const y = clamp(center.dy, viewport[1]);
  const endX = clamp(x + dxScroll, viewport[0]);
  const endY = clamp(y + dyScroll, viewport[1]);
  const distance = Math.max(Math.abs(endX - x), Math.abs(endY - y));
  const steps = Math.max(1, Math.min(distance, Math.round((duration * frequency) / 1000)));
  const moves = Array.from({length: steps}, (_, i) => ({
    type: 'pointerMove',
    x: x + Math.round(((endX - x) * (i + 1)) / steps),
    y: y + Math.round(((endY - y) * (i + 1)) / steps),
    duration: Math.round((duration * (i + 1)) / steps) - Math.round((duration * i) / steps),
  }));
  const releasePauseMs = 100;
  const actions = [
    {type: 'pointerMove', x, y, duration: 0},
    {type: 'pointerDown', button: 0},
    ...moves,
    // Release after the pointer stops so a fling cannot skip the target
    // while Flutter waits for the next idle frame.
    {type: 'pause', duration: releasePauseMs},
    {type: 'pointerUp', button: 0},
  ];
  // Flutter has one reply slot. Keep polling it even when ChromeDriver rejects a gesture.
  const timeout = remainingMs();
  const result = await browser.execute(
    {...JSON.parse(decode(item)), command, timeout},
    async (remainingMs) => {
      if (duration + releasePauseMs > remainingMs) {
        return;
      }
      try {
        await browser.performActions([
          {type: 'pointer', id: 'flutter-scroll', parameters: {pointerType: 'touch'}, actions},
        ]);
      } catch {
        // A rejected sequence may have left a pointer down. Reset before retrying.
        await browser.releaseActions().catch(() => {});
      }
    },
    null,
  );
  if (result.isError) {
    throw new Error(`Flutter ${command} failed: ${JSON.stringify(result.response)}`);
  }
}

const MAX_DESKTOP_FINDER_WAIT_MS = 250;

async function scrollUntilOnNativeDesktop(
  self: FlutterDriverHost,
  element: string,
  wait: typeof waitFor,
  {item, gesture}: ReturnType<typeof parseScrollUntilOptions>,
  {remainingMs, waitForReply}: ReturnType<typeof createScrollDeadline>,
) {
  // A newly built item can still be outside the hit-test area. Check the finder before each drag.
  const gestureFits = (ms?: number) => ms === undefined || gesture.durationMilliseconds < ms;
  for (;;) {
    const ms = remainingMs();
    if (!gestureFits(ms)) {
      await waitForReply(wait(self, item, ms, ms), ms);
      return;
    }

    // Reserve enough of the command timeout for the next drag.
    const finderBudget = (ms ?? Infinity) - gesture.durationMilliseconds;
    const probeMs = Math.min(MAX_DESKTOP_FINDER_WAIT_MS, Math.max(1, finderBudget));
    try {
      await waitForReply(wait(self, item, probeMs, ms), ms);
      return;
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) {
        throw error;
      }
    }

    const dragMs = remainingMs();
    if (gestureFits(dragMs)) {
      await waitForReply(scroll(self, element, gesture, dragMs), dragMs);
    }
  }
}

async function scrollUntilOnMobile(
  self: FlutterDriverHost,
  element: string,
  wait: typeof waitFor,
  {item, gesture}: ReturnType<typeof parseScrollUntilOptions>,
  {remainingMs, waitForReply}: ReturnType<typeof createScrollDeadline>,
) {
  // Observe the finder immediately so a failure during a gesture is retained.
  const finderTimeout = remainingMs();
  const target = wait(self, item, finderTimeout, finderTimeout);
  let pending = true;
  const finishWait = () => {
    pending = false;
  };
  void target.then(finishWait, finishWait);
  while (pending) {
    const ms = remainingMs();
    if (ms !== undefined && gesture.durationMilliseconds >= ms) {
      await waitForReply(target, ms);
      break;
    }
    try {
      await waitForReply(scroll(self, element, gesture, ms), ms);
    } catch (error) {
      if (error instanceof errors.TimeoutError || error instanceof errors.InvalidArgumentError) {
        throw error;
      }
      // A transient gesture error can be retried while the finder is pending.
      await delay(Math.min(10, remainingMs() ?? 10));
    }
  }
  await target;
}

const scrollUntil =
  (wait: typeof waitFor, command: 'waitFor' | 'waitForTappable') =>
  async (self: FlutterDriverHost, element: string, opts: ScrollUntilOptions) => {
    const options = parseScrollUntilOptions(opts);
    const {item, alignment, timeout} = options;
    // FIXME: Introduce a shared finite default for mobile and Chromium in a future breaking release.
    const deadline = createScrollDeadline(timeout);
    if (self._desktopChromium) {
      const center = await self._executeElementCommand(
        'get_offset',
        element,
        {
          offsetType: 'center',
          timeout: deadline.remainingMs(),
        },
        null,
      );
      await scrollUntilInBrowser(self._desktopChromium, command, center, opts, deadline.remainingMs);
      return scrollIntoView(self, item, {alignment, timeout: deadline.remainingMs()}, null);
    }
    if (self._nativeDesktop) {
      await scrollUntilOnNativeDesktop(self, element, wait, options, deadline);
    } else {
      await scrollUntilOnMobile(self, element, wait, options, deadline);
    }
    const ms = deadline.remainingMs();
    return deadline.waitForReply(scrollIntoView(self, item, {alignment, timeout: ms}, ms), ms);
  };

export const scrollUntilVisible = scrollUntil(waitFor, 'waitFor');
export const scrollUntilTapable = scrollUntil(waitForTappable, 'waitForTappable');

export const scrollIntoView = async (
  self: FlutterDriverHost,
  elementBase64: string,
  opts: {
    alignment: number;
    timeout?: number;
  },
  replyTimeout?: number | null,
) => {
  const {alignment = 0.0, timeout} = opts;
  if (typeof alignment !== `number` || (typeof timeout !== `undefined` && typeof timeout !== `number`)) {
    throw new errors.InvalidArgumentError('alignment and timeout must be numbers');
  }

  const args = typeof timeout === `number` ? {alignment, timeout} : {alignment};

  return await self._executeElementCommand(`scrollIntoView`, elementBase64, args, replyTimeout);
};
