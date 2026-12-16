import {errors} from 'appium/driver.js';

import {DriverCommandError, DriverCommandTimeoutError} from '../../errors.js';
import type {CommandContext} from '../call.js';
import {finderInputArg, optionalTimeoutArg} from './args.js';

const DEFAULT_ASSERT_TIMEOUT_MS = 5000;

/** `flutter:assertVisible`, `assertNotVisible` and `assertTappable`: resolve when the assertion holds in time. */
export const assertionCommands = {
  assertVisible: (ctx: CommandContext, args: unknown[]) => assert(ctx, 'waitFor', args, {visible: true}),
  assertNotVisible: (ctx: CommandContext, args: unknown[]) => assert(ctx, 'waitForAbsent', args),
  assertTappable: (ctx: CommandContext, args: unknown[]) => assert(ctx, 'waitForTappable', args),
};

async function assert(
  ctx: CommandContext,
  command: string,
  [input, timeout]: unknown[],
  extra: Record<string, unknown> = {},
): Promise<null> {
  const {finder} = finderInputArg(input);
  const limit = optionalTimeoutArg(timeout) ?? DEFAULT_ASSERT_TIMEOUT_MS;
  try {
    await ctx.command(command, {finder, args: extra, timeout: limit});
  } catch (err) {
    if (!(err instanceof DriverCommandError)) {
      throw err;
    }
    const message = `Assertion failed on command "${command}" within ${limit}ms\n${err.message}`;
    throw err instanceof DriverCommandTimeoutError
      ? new errors.TimeoutError(message)
      : new errors.UnknownError(message);
  }
  return null;
}
