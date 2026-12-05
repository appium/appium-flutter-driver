import {errors} from 'appium/driver.js';
import _ from 'lodash';

import type {FlutterDriver} from '../../driver.js';
import {decode} from '../../sessions/base64url.js';
import {DEFAULT_BROWSER_TIMEOUT_MS, type DesktopChromium} from '../../sessions/desktop-chromium.js';
import {waitFor, waitForTappable} from './wait.js';

export const scroll = async (
  self: FlutterDriver,
  elementBase64: string,
  opts: {
    dx: number;
    dy: number;
    durationMilliseconds: number;
    frequency?: number;
  },
) => {
  const {dx, dy, durationMilliseconds, frequency = 60} = opts;

  if (
    typeof dx !== `number` ||
    typeof dy !== `number` ||
    typeof durationMilliseconds !== `number` ||
    typeof frequency !== `number`
  ) {
    // @todo BaseDriver's errors.InvalidArgumentError();
    throw new Error(`${opts} is not a valid options`);
  }

  if (dx === 0 && dy === 0) {
    // @todo BaseDriver's errors.InvalidArgumentError();
    throw new Error(`${opts} is not a valid options`);
  }

  return await self.executeElementCommand(`scroll`, elementBase64, {
    dx,
    dy,
    // 'scroll' expects microseconds
    // https://github.com/flutter/flutter/blob/master/packages/flutter_driver/lib/src/common/gesture.dart#L33-L38
    duration: durationMilliseconds * 1000,
    frequency,
  });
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
    throw new Error(`Invalid longTap options: ${JSON.stringify(options)}`);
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

const shouldRetry = (startAt: number, waitTimeoutMilliseconds?: number): boolean => {
  if (!waitTimeoutMilliseconds) {
    // Then, the scroll should continue infinitely
    return true;
  }

  return Date.now() - startAt < _.toInteger(waitTimeoutMilliseconds);
};

interface ScrollUntilOptions {
  item: string;
  alignment: number;
  dxScroll: number;
  dyScroll: number;
  durationMilliseconds: number;
  frequency?: number;
  waitTimeoutMilliseconds?: number;
}

async function scrollUntilInBrowser(
  browser: DesktopChromium,
  command: 'waitFor' | 'waitForTappable',
  center: {dx: number; dy: number},
  {item, dxScroll = 0, dyScroll = 0, durationMilliseconds: duration = 100, frequency = 60}: ScrollUntilOptions,
  deadline: number,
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
  const timeout = deadline - Date.now();
  if (timeout <= 0) {
    throw new errors.TimeoutError(`Flutter ${command} exceeded the scroll timeout`);
  }
  const result = await browser.execute({...JSON.parse(decode(item)), command, timeout}, async (remainingMs) => {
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
  });
  if (result.isError) {
    throw new Error(`Flutter ${command} failed: ${JSON.stringify(result.response)}`);
  }
}

const scrollUntil =
  (wait: typeof waitFor, command: 'waitFor' | 'waitForTappable') =>
  async (self: FlutterDriver, elementBase64: string, opts: ScrollUntilOptions) => {
    const {
      item,
      alignment = 0.0,
      dxScroll = 0,
      dyScroll = 0,
      durationMilliseconds = 100,
      frequency,
      waitTimeoutMilliseconds,
    } = opts;

    if (!validateOps(alignment, dxScroll, dyScroll)) {
      throw new Error(`${opts} is not a valid options`);
    }

    if (self.desktopChromium) {
      const timeout = waitTimeoutMilliseconds ?? DEFAULT_BROWSER_TIMEOUT_MS;
      const deadline = Date.now() + timeout;
      const remainingMs = () => Math.max(0, deadline - Date.now());
      const center = await self.executeElementCommand('get_offset', elementBase64, {offsetType: 'center', timeout});
      await scrollUntilInBrowser(self.desktopChromium, command, center, opts, deadline);
      return scrollIntoView(self, item, {alignment, timeout: remainingMs()});
    }

    // An expectation for checking that an element, known to be present on the widget tree, is visible
    let isVisible = false;
    void (async () => {
      try {
        await wait(self, item, waitTimeoutMilliseconds);
        isVisible = true;
      } catch {}
    })();
    const startAt = Date.now();
    while (!isVisible && shouldRetry(startAt, waitTimeoutMilliseconds)) {
      try {
        await scroll(self, elementBase64, {
          dx: dxScroll,
          dy: dyScroll,
          durationMilliseconds,
          frequency,
        });
      } catch {
        /* go to the next scroll */
      }
    }

    if (!isVisible) {
      throw new Error(`Stop scrolling as timeout ${waitTimeoutMilliseconds}`);
    }

    return scrollIntoView(self, item, {alignment});
  };

export const scrollUntilVisible = scrollUntil(waitFor, 'waitFor');
export const scrollUntilTapable = scrollUntil(waitForTappable, 'waitForTappable');

export const scrollIntoView = async (
  self: FlutterDriver,
  elementBase64: string,
  opts: {
    alignment: number;
    timeout?: number;
  },
) => {
  const {alignment = 0.0, timeout} = opts;
  if (typeof alignment !== `number` || (typeof timeout !== `undefined` && typeof timeout !== `number`)) {
    // @todo BaseDriver's errors.InvalidArgumentError();
    throw new Error(`${opts} is not a valid options`);
  }

  const args = typeof timeout === `number` ? {alignment, timeout} : {alignment};

  return await self.executeElementCommand(`scrollIntoView`, elementBase64, args);
};
