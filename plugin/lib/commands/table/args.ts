import {errors} from 'appium/driver.js';

import {decodeFinder, elementIdOf, type Finder} from '../../finders.js';

/** A finder argument: the id as the client sent it, and what it decodes to. */
export interface FinderArg {
  id: string;
  finder: Finder;
}

/**
 * Reads a finder argument of a `flutter:` script.
 * @param value The finder id or an element object.
 * @param name The argument's name for the error message.
 * @throws InvalidArgumentError when the value is no finder.
 */
export function finderArg(value: unknown, name = 'finder'): FinderArg {
  const id = elementIdOf(value);
  const finder = decodeFinder(value);
  if (!id || !finder) {
    throw new errors.InvalidArgumentError(`${name} must be a finder created by an appium-flutter-finder library`);
  }
  return {id, finder};
}

/**
 * Reads an optional timeout argument of a `flutter:` script.
 * @param value The timeout in ms, or nothing.
 * @param name The argument's name for the error message.
 * @throws InvalidArgumentError when the value is not a non-negative number.
 */
export function optionalTimeoutArg(value: unknown, name = 'timeout'): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new errors.InvalidArgumentError(`${name} must be a non-negative number of milliseconds`);
  }
  return value;
}

/**
 * Reads a finder given in any of the forms the old driver accepted: an id, an element object, a raw finder
 * object, or `{key}`, `{text}` or `{label}`.
 * @param value The finder.
 * @param name The argument's name for the error message.
 * @throws InvalidArgumentError when the value is no finder.
 */
export function finderInputArg(value: unknown, name = 'finder'): FinderArg {
  if (value && typeof value === 'object' && !elementIdOf(value)) {
    const input = value as Record<string, unknown>;
    const finder = rawFinder(input);
    if (finder) {
      return {id: Buffer.from(JSON.stringify(finder)).toString('base64url'), finder};
    }
  }
  return finderArg(value, name);
}

/**
 * Reads a required boolean argument.
 * @param value The argument.
 * @param message The error message when it is not a boolean.
 */
export function booleanArg(value: unknown, message: string): boolean {
  if (typeof value !== 'boolean') {
    throw new errors.InvalidArgumentError(message);
  }
  return value;
}

/**
 * Reads an optional options object; nothing gives an empty one.
 * @param value The argument.
 * @param name The argument's name for the error message.
 */
export function optionsArg(value: unknown, name = 'options'): Record<string, unknown> {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new errors.InvalidArgumentError(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function rawFinder(input: Record<string, unknown>): Finder | undefined {
  if (typeof input.finderType === 'string') {
    return input as Finder;
  }
  if (typeof input.key === 'string' || typeof input.key === 'number') {
    return {
      finderType: 'ByValueKey',
      keyValueString: input.key,
      keyValueType: typeof input.key === 'string' ? 'String' : 'int',
    };
  }
  if (typeof input.text === 'string') {
    return {finderType: 'ByText', text: input.text};
  }
  if (typeof input.label === 'string') {
    return {finderType: 'ByTooltipMessage', text: input.label};
  }
  return undefined;
}
