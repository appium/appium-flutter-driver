import {errors} from 'appium/driver.js';

import type {CommandContext} from '../call.js';
import {booleanArg} from './args.js';

/** Mirrors Flutter's `TextInputAction` (packages/flutter_driver/lib/src/common/text_input_action.dart). */
export const TEXT_INPUT_ACTIONS = [
  'none',
  'unspecified',
  'done',
  'go',
  'search',
  'send',
  'next',
  'previous',
  'continueAction',
  'join',
  'route',
  'emergencyCall',
  'newline',
] as const;

/** Text entry scripts; the first two return the extension's reply as the old driver did. */
export const textCommands = {
  setTextEntryEmulation: (ctx: CommandContext, [enabled]: unknown[]) =>
    ctx.raw('set_text_entry_emulation', {
      args: {enabled: booleanArg(enabled, 'setTextEntryEmulation expects a boolean')},
    }),
  enterText: (ctx: CommandContext, [text]: unknown[]) => {
    if (typeof text !== 'string') {
      throw new errors.InvalidArgumentError('enterText expects a string');
    }
    return ctx.raw('enter_text', {args: {text}});
  },
  sendTextInputAction: (ctx: CommandContext, [action]: unknown[]) => {
    if (typeof action !== 'string' || !(TEXT_INPUT_ACTIONS as readonly string[]).includes(action)) {
      throw new errors.InvalidArgumentError(
        `Invalid text input action: ${JSON.stringify(action) ?? String(action)}. Valid actions are: ${TEXT_INPUT_ACTIONS.join(', ')}`,
      );
    }
    return ctx.command('send_text_input_action', {args: {action}});
  },
};
