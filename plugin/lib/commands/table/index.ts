import type {CommandContext} from '../call.js';
import {checkCondition, waitCommands} from './wait.js';

/** A `flutter:` script: gets the parsed-by-itself arguments of the call. */
export type Handler = (ctx: CommandContext, args: unknown[]) => Promise<unknown>;

/**
 * Every `flutter:<name>` script the plugin serves. To add one: write the handler in a file here, parsing its
 * own arguments (throw `InvalidArgumentError`), and list it below.
 */
export const table: Readonly<Record<string, Handler>> = {
  ...waitCommands,
  checkCondition,
  checkHealth: async (ctx) => (await ctx.command('get_health')).status,
  getVMServiceUrl: async (ctx) => ctx.session.vmServiceUrl ?? null,
};
