import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../../driver-host.js';
import {getTransport} from '../flutter-driver.js';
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

const scrollUntil =
  (wait: typeof waitFor, command: 'waitFor' | 'waitForTappable') =>
  async (self: FlutterDriverHost, element: string, opts: ScrollUntilOptions) => {
    const options = parseScrollUntilOptions(opts);
    const {item, alignment, gesture, timeout} = options;
    // FIXME: Introduce a shared finite default for mobile and Chromium in a future breaking release.
    const deadline = createScrollDeadline(timeout);
    return await getTransport(self).scrollUntil({
      command,
      element,
      item,
      options: opts,
      gesture,
      remainingMs: deadline.remainingMs,
      waitForReply: deadline.waitForReply,
      wait: (ms, replyTimeout) => wait(self, item, ms, replyTimeout ?? undefined),
      drag: (ms) => scroll(self, element, gesture, ms),
      centerOf: (ms) => self._executeElementCommand('get_offset', element, {offsetType: 'center', timeout: ms}, null),
      intoView: (ms, replyTimeout) => scrollIntoView(self, item, {alignment, timeout: ms}, replyTimeout),
    });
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
