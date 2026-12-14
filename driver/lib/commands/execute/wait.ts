import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../../driver.js';
import {FlutterCommandTimeoutError} from '../../sessions/observatory.js';

const waitForConstructor =
  (command: `waitForAbsent` | `waitFor` | `waitForTappable`) =>
  async (
    self: FlutterDriver,
    elementBase64: string,
    durationMilliseconds?: number,
    replyTimeout?: number,
  ): Promise<string> => {
    let args = {};

    if (typeof durationMilliseconds === `number`) {
      args = {
        timeout: durationMilliseconds,
      };
    } else if (typeof durationMilliseconds !== `undefined`) {
      throw new errors.InvalidArgumentError('durationMilliseconds must be a number');
    }

    await self.executeElementCommand(command, elementBase64, args, replyTimeout);
    return elementBase64;
  };

export const waitForAbsent = waitForConstructor(`waitForAbsent`);

export const waitFor = waitForConstructor(`waitFor`);

export const waitForTappable = waitForConstructor(`waitForTappable`);

const WAIT_CONDITIONS = {
  waitFor,
  waitForAbsent,
  waitForTappable,
} as const;

export type WaitCondition = keyof typeof WAIT_CONDITIONS;

/**
 * Checks whether a wait condition (`waitFor`, `waitForAbsent`, or `waitForTappable`)
 * succeeds within the optional timeout. Returns `true` on success, `false` on timeout,
 * and rethrows any other error.
 */
export const checkCondition = async (
  self: FlutterDriver,
  condition: WaitCondition,
  elementBase64: string,
  durationMilliseconds?: number,
  replyTimeout?: number,
): Promise<boolean> => {
  if (typeof condition !== 'string' || !Object.hasOwn(WAIT_CONDITIONS, condition)) {
    throw new errors.InvalidArgumentError(
      `Invalid condition "${String(condition)}". Must be one of: ${Object.keys(WAIT_CONDITIONS).join(', ')}`,
    );
  }

  try {
    await WAIT_CONDITIONS[condition](self, elementBase64, durationMilliseconds, replyTimeout);
    return true;
  } catch (err) {
    if (err instanceof FlutterCommandTimeoutError) {
      return false;
    }
    throw err;
  }
};
