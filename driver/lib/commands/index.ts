import {executeElementCommand, executeGetIsolateCommand, executeGetVMCommand} from '../sessions/observatory.js';
import {getClipboard, setClipboard} from './clipboard.js';
import {getContexts, getCurrentContext, setContext} from './context.js';
import {clear, click, getText, setValue} from './element.js';
import {execute} from './execute.js';
import {getScreenshot} from './screen.js';

/**
 * The commands that the driver gets as prototype methods, assigned in `driver.ts`.
 * To add a command: write it in a module here, list it below, and the driver class gets its signature.
 */
export const commands = {
  clear,
  click,
  execute,
  executeAsync: execute,
  getClipboard,
  getContexts,
  getCurrentContext,
  getScreenshot,
  getText,
  setClipboard,
  setContext,
  setValue,
};

/** The Flutter driver helpers that the commands and the sessions share; not part of the public API. */
export const internalCommands = {
  _executeElementCommand: executeElementCommand,
  _executeGetIsolateCommand: executeGetIsolateCommand,
  _executeGetVMCommand: executeGetVMCommand,
};

/** The signatures of the commands, without the `this` of the module functions. */
export type Commands = {[K in keyof typeof commands]: OmitThisParameter<(typeof commands)[K]>};
