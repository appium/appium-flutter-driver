import {setTimeout as delay} from 'node:timers/promises';

import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../../driver.js';
import {waitFor, waitForTappable} from './wait.js';

const MAX_TIMER_MS = 2_147_483_647;

export const scroll = async (
  self: FlutterDriver,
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

  return await self.executeElementCommand(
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
  self: FlutterDriver,
  elementBase64: string,
  options: {
    durationMilliseconds: number;
    frequency?: number;
  },
) => {
  const {durationMilliseconds = 1000, frequency = 60} = options;

  if (typeof durationMilliseconds !== 'number' || typeof frequency !== 'number') {
    throw new errors.InvalidArgumentError('durationMilliseconds and frequency must be numbers');
  }

  return await self.executeElementCommand('scroll', elementBase64, {
    dx: 0,
    dy: 0,
    duration: durationMilliseconds * 1000,
    frequency,
  });
};

const validateOps = (alignment: any, dxScroll: any, dyScroll: any): boolean => {
  if (typeof alignment !== `number` || typeof dxScroll !== `number` || typeof dyScroll !== `number`) {
    return false;
  }

  if (dxScroll === 0 && dyScroll === 0) {
    return false;
  }

  return true;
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

const scrollUntil =
  (wait: typeof waitFor) => async (self: FlutterDriver, element: string, opts: ScrollUntilOptions) => {
    const {
      item,
      alignment = 0,
      dxScroll = 0,
      dyScroll = 0,
      durationMilliseconds = 100,
      frequency,
      waitTimeoutMilliseconds: timeout,
    } = opts;
    if (!validateOps(alignment, dxScroll, dyScroll)) {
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

    const {remainingMs, waitForReply} = createScrollDeadline(timeout);
    // Observe the finder immediately so a failure during a gesture is retained.
    const finderTimeout = remainingMs();
    const target = wait(self, item, finderTimeout, finderTimeout);
    let pending = true;
    const markSettled = () => {
      pending = false;
    };
    void target.then(markSettled, markSettled);
    const gesture = {dx: dxScroll, dy: dyScroll, durationMilliseconds, frequency};
    while (pending) {
      const ms = remainingMs();
      if (ms !== undefined && durationMilliseconds >= ms) {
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
    const ms = remainingMs();
    return await waitForReply(scrollIntoView(self, item, {alignment, timeout: ms}, ms), ms);
  };

export const scrollUntilVisible = scrollUntil(waitFor);
export const scrollUntilTapable = scrollUntil(waitForTappable);

export const scrollIntoView = async (
  self: FlutterDriver,
  elementBase64: string,
  opts: {
    alignment: number;
    timeout?: number;
  },
  replyTimeout?: number,
) => {
  const {alignment = 0.0, timeout} = opts;
  if (typeof alignment !== `number` || (typeof timeout !== `undefined` && typeof timeout !== `number`)) {
    throw new errors.InvalidArgumentError('alignment and timeout must be numbers');
  }

  const args = typeof timeout === `number` ? {alignment, timeout} : {alignment};

  return await self.executeElementCommand(`scrollIntoView`, elementBase64, args, replyTimeout);
};
