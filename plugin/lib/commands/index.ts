import {getContexts, getCurrentContext, setContext} from './context.js';

/**
 * Command mixins, assigned to the plugin prototype in `plugin.ts`.
 * To add a command: write it in a file here (with a `declare module '../plugin.js'` entry) and list it below.
 */
export const commands = {
  getContexts,
  getCurrentContext,
  setContext,
};
