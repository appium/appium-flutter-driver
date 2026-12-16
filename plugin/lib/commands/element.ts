import type {ExternalDriver} from '@appium/types';
import {errors} from 'appium/driver.js';

import {FLUTTER_CONTEXT, NATIVE_CONTEXT} from '../constants.js';
import {decodeFinder, type Finder} from '../finders.js';
import type {Next} from '../types.js';
import {type CommandContext, withFlutter} from './call.js';
import type {CommandHost} from './host.js';

/** The element commands as the plugin exposes them. */
export interface ElementCommands {
  click(next: Next, driver: ExternalDriver, elementId: string): Promise<unknown>;
  getText(next: Next, driver: ExternalDriver, elementId: string): Promise<string | null>;
  setValue(next: Next, driver: ExternalDriver, text: unknown, elementId: string): Promise<unknown>;
  clear(next: Next, driver: ExternalDriver, elementId: string): Promise<unknown>;
}

/**
 * Taps the element given by a finder id; ids of the host driver go to the host outside the `FLUTTER` context.
 * @param next Continues with the host driver.
 * @param driver The host driver.
 * @param elementId The finder id (or host element id).
 */
export async function click(this: CommandHost, next: Next, driver: ExternalDriver, elementId: string) {
  return await onElement(this, next, driver, elementId, async (ctx, finder) => {
    await tap(ctx, finder);
    return null;
  });
}

/**
 * Reads the text of the element given by a finder id.
 * @param next Continues with the host driver.
 * @param driver The host driver.
 * @param elementId The finder id (or host element id).
 * @returns The text, or `null` when the element has none.
 */
export async function getText(this: CommandHost, next: Next, driver: ExternalDriver, elementId: string) {
  return await onElement(
    this,
    next,
    driver,
    elementId,
    async (ctx, finder) => (await ctx.command('get_text', {finder})).text as string | null,
  );
}

/**
 * Focuses the element given by a finder id, then enters the text.
 * The arguments are named: Appium appends the session id after the element id.
 * @param next Continues with the host driver.
 * @param driver The host driver.
 * @param text The text, a string or a list of strings that are joined.
 * @param elementId The finder id (or host element id).
 */
export async function setValue(
  this: CommandHost,
  next: Next,
  driver: ExternalDriver,
  text: unknown,
  elementId: string,
) {
  return await onElement(this, next, driver, elementId, (ctx, finder) => enterText(ctx, finder, textOf(text)));
}

/**
 * Empties the element given by a finder id: focuses it, then enters an empty text.
 * @param next Continues with the host driver.
 * @param driver The host driver.
 * @param elementId The finder id (or host element id).
 */
export async function clear(this: CommandHost, next: Next, driver: ExternalDriver, elementId: string) {
  return await onElement(this, next, driver, elementId, (ctx, finder) => enterText(ctx, finder, ''));
}

/**
 * Runs an element command in the app when the id is a finder and the session is in the `FLUTTER` context.
 * Ids of the host driver go to the host; a finder or a host id in the wrong context is an error.
 */
async function onElement<T>(
  host: CommandHost,
  next: Next,
  driver: ExternalDriver,
  elementId: string,
  run: (ctx: CommandContext, finder: Finder) => Promise<T>,
): Promise<T> {
  const finder = decodeFinder(elementId);
  if (!host._session) {
    return await next();
  }
  if (!host._inFlutterContext) {
    if (finder) {
      throw new errors.InvalidContextError(`Finders work in the ${FLUTTER_CONTEXT} context: switch to it first`);
    }
    return await next();
  }
  if (!finder) {
    throw new errors.InvalidContextError(
      `Only finders are elements in the ${FLUTTER_CONTEXT} context: switch to ${NATIVE_CONTEXT} to use this element`,
    );
  }
  return await withFlutter(host, driver, (ctx) => run(ctx, finder));
}

const tap = (ctx: CommandContext, finder: Finder) => ctx.command('tap', {finder});

async function enterText(ctx: CommandContext, finder: Finder, text: string): Promise<null> {
  await tap(ctx, finder); // acquire focus
  await ctx.command('enter_text', {args: {text}});
  return null;
}

/** Joins the text of a `setValue` call, which is a string or a list of strings. */
function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && value.every((part) => typeof part === 'string')) {
    return value.join('');
  }
  throw new errors.InvalidArgumentError(`Invalid text: ${JSON.stringify(value)}`);
}
