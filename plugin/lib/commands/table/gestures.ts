import {errors} from 'appium/driver.js';

import type {CommandContext} from '../call.js';
import {finderArg, optionalTimeoutArg, optionsArg} from './args.js';

/** Gesture scripts on a finder. */
export const gestureCommands = {
  clickElement: (ctx: CommandContext, [finder, options]: unknown[]) =>
    ctx.command('tap', {
      finder: finderArg(finder).finder,
      timeout: optionalTimeoutArg(optionsArg(options).timeout) ?? 1000,
    }),
  // A tap that is held: a scroll of no distance for the duration, whose unit is microseconds
  longTap: (ctx: CommandContext, [finder, options]: unknown[]) => {
    const {durationMilliseconds = 1000, frequency = 60} = optionsArg(options);
    if (typeof durationMilliseconds !== 'number' || typeof frequency !== 'number') {
      throw new errors.InvalidArgumentError('durationMilliseconds and frequency must be numbers');
    }
    return ctx.command('scroll', {
      finder: finderArg(finder).finder,
      args: {dx: 0, dy: 0, duration: durationMilliseconds * 1000, frequency},
      duration: durationMilliseconds,
    });
  },
};
