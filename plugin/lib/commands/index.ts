import {type ContextCommands, getContexts, getCurrentContext, setContext} from './context.js';

/** Every command the mixins add to the plugin. */
export type Commands = ContextCommands;

/**
 * Command mixins, assigned to the plugin prototype in `plugin.ts`.
 * To add a command: write it in a file here (with its signature in an interface, added to `Commands`) and list it below.
 */
export const commands = {
  getContexts,
  getCurrentContext,
  setContext,
};
