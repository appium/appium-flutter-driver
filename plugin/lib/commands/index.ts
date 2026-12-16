import {type ContextCommands, getContexts, getCurrentContext, setContext} from './context.js';
import {clear, click, type ElementCommands, getText, setValue} from './element.js';
import {execute, executeAsync, type ExecuteCommands} from './execute.js';
import {getScreenshot, type ScreenshotCommands} from './screenshot.js';

/** Every command the mixins add to the plugin. */
export type Commands = ContextCommands & ElementCommands & ExecuteCommands & ScreenshotCommands;

/**
 * Command mixins, assigned to the plugin prototype in `plugin.ts`.
 * To add a command: write it in a file here (with its signature in an interface, added to `Commands`) and list it below.
 */
export const commands = {
  clear,
  click,
  execute,
  executeAsync,
  getContexts,
  getCurrentContext,
  getScreenshot,
  getText,
  setContext,
  setValue,
};
