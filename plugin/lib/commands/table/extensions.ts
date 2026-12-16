import {errors} from 'appium/driver.js';

import type {CommandContext} from '../call.js';
import {optionsArg} from './args.js';

/** Scripts for the app's own channel and command extensions; most return the extension's reply as the old driver did. */
export const extensionCommands = {
  requestData: (ctx: CommandContext, [message]: unknown[]) => ctx.raw('request_data', {args: {message}}),
  getTextWithCommandExtension: (ctx: CommandContext, [params]: unknown[]) =>
    ctx.raw('getTextWithCommandExtension', {args: {findBy: optionsArg(params, 'params').findBy}}),
  dragAndDropWithCommandExtension: (ctx: CommandContext, [params]: unknown[]) =>
    ctx.raw('dragAndDropWithCommandExtension', {args: optionsArg(params, 'params')}),
  customCommandExtension: (ctx: CommandContext, [params]: unknown[]) => {
    const {command, args} = optionsArg(params, 'params');
    if (typeof command !== 'string' || !command.trim()) {
      throw new errors.InvalidArgumentError('customCommandExtension requires a non-empty command name');
    }
    return ctx.command(command, {args: optionsArg(args ?? {}, 'args')});
  },
};
