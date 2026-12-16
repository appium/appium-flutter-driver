import {errors} from 'appium/driver.js';

import type {CommandContext} from '../call.js';
import {finderArg, optionalTimeoutArg, optionsArg} from './args.js';

/** Gesture scripts on a finder. */
export const gestureCommands = {
  clickElement: (ctx: CommandContext, [finder, options]: unknown[]) =>
    ctx.command('tap', {
      finder: finderArg(finder),
      timeout: optionalTimeoutArg(optionsArg(options).timeout) ?? 1000,
    }),
  // A tap that is held: a scroll of no distance for the duration, whose unit is microseconds
  longTap: (ctx: CommandContext, [finder, options]: unknown[]) => {
    const {durationMilliseconds = 1000, frequency = 60} = optionsArg(options);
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
    return ctx.command('scroll', {
      finder: finderArg(finder),
      args: {dx: 0, dy: 0, duration: durationMilliseconds * 1000, frequency},
      duration: durationMilliseconds,
    });
  },
};
