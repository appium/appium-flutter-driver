import {errors} from 'appium/driver.js';

import type {CommandContext} from '../call.js';
import {booleanArg, optionalTimeoutArg} from './args.js';

/** Synchronization scripts: conditions of the Flutter driver and frame sync. */
export const syncCommands = {
  waitForCondition: (ctx: CommandContext, [conditionName]: unknown[]) => {
    if (typeof conditionName !== 'string' || conditionName === '') {
      throw new errors.InvalidArgumentError('waitForCondition expects the name of a condition');
    }
    return ctx.command('waitForCondition', {args: {conditionName}});
  },
  waitUntilNoTransientCallbacks: (ctx: CommandContext, [timeout]: unknown[]) =>
    ctx.command('waitForCondition', {
      args: {conditionName: 'NoTransientCallbacksCondition'},
      timeout: optionalTimeoutArg(timeout),
    }),
  waitForFirstFrame: (ctx: CommandContext) =>
    ctx.command('waitForCondition', {args: {conditionName: 'FirstFrameRasterizedCondition'}}),
  // Returns the extension's reply as the old driver did
  setFrameSync: (ctx: CommandContext, [enabled, durationMilliseconds]: unknown[]) =>
    ctx.raw('set_frame_sync', {
      args: {enabled: booleanArg(enabled, 'setFrameSync expects a boolean')},
      timeout: optionalTimeoutArg(durationMilliseconds, 'durationMilliseconds'),
    }),
};
