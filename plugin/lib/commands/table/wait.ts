import {errors} from 'appium/driver.js';

import {DriverCommandTimeoutError} from '../../errors.js';
import type {CommandContext} from '../call.js';
import {finderArg, optionalTimeoutArg} from './args.js';

const DEFAULT_CHECK_TIMEOUT_MS = 5000;
const WAITS = ['waitFor', 'waitForAbsent', 'waitForTappable'] as const;
type Wait = (typeof WAITS)[number];

/** `flutter:waitFor`, `waitForAbsent` and `waitForTappable`: resolve with the finder once the condition holds. */
export const waitCommands = Object.fromEntries(
  WAITS.map((name) => [name, (ctx: CommandContext, args: unknown[]) => wait(ctx, name, args)]),
);

/**
 * `flutter:checkCondition`: whether a wait condition holds within the timeout, instead of failing.
 * @param ctx The session to run the wait in.
 * @param args The condition (a wait command name), the finder and the timeout in ms (default 5000).
 * @returns `true` when the condition held, `false` when the driver gave up waiting.
 */
export async function checkCondition(ctx: CommandContext, [condition, finder, timeout]: unknown[]): Promise<boolean> {
  if (typeof condition !== 'string' || !(WAITS as readonly string[]).includes(condition)) {
    throw new errors.InvalidArgumentError(
      `Invalid condition "${String(condition)}". Must be one of: ${WAITS.join(', ')}`,
    );
  }
  try {
    await wait(ctx, condition as Wait, [finder, optionalTimeoutArg(timeout) ?? DEFAULT_CHECK_TIMEOUT_MS]);
    return true;
  } catch (err) {
    if (err instanceof DriverCommandTimeoutError) {
      return false;
    }
    throw err;
  }
}

async function wait(ctx: CommandContext, command: Wait, [finder, timeout]: unknown[]): Promise<unknown> {
  const {finder: target} = finderArg(finder);
  await ctx.command(command, {finder: target, timeout: optionalTimeoutArg(timeout)});
  return finder;
}
