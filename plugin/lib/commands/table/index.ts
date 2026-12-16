import type {CommandContext} from '../call.js';
import {assertionCommands} from './assertions.js';
import {extensionCommands} from './extensions.js';
import {geometryCommands} from './geometry.js';
import {gestureCommands} from './gestures.js';
import {scrollCommands} from './scroll.js';
import {syncCommands} from './sync.js';
import {textCommands} from './text.js';
import {vmCommands} from './vm.js';
import {checkCondition, waitCommands} from './wait.js';

/** A `flutter:` script: gets the arguments of the call, which it parses itself. */
export type Handler = (ctx: CommandContext, args: unknown[]) => Promise<unknown>;

/**
 * Every `flutter:<name>` script the plugin serves. To add one: write the handler in a file here, parsing its
 * own arguments (throw `InvalidArgumentError`), and list its group below.
 */
export const table: Readonly<Record<string, Handler>> = {
  ...assertionCommands,
  ...extensionCommands,
  ...geometryCommands,
  ...gestureCommands,
  ...scrollCommands,
  ...syncCommands,
  ...textCommands,
  ...vmCommands,
  ...waitCommands,
  checkCondition,
};
