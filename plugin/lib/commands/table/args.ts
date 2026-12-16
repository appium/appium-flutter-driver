import {errors} from 'appium/driver.js';

import {decodeFinder, elementIdOf, type Finder} from '../../finders.js';

/** A finder argument: the id as the client sent it, and what it decodes to. */
export interface FinderArg {
  id: string;
  finder: Finder;
}

export function finderArg(value: unknown, name = 'finder'): FinderArg {
  const id = elementIdOf(value);
  const finder = decodeFinder(value);
  if (!id || !finder) {
    throw new errors.InvalidArgumentError(`${name} must be a finder created by an appium-flutter-finder library`);
  }
  return {id, finder};
}

export function optionalTimeoutArg(value: unknown, name = 'timeout'): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new errors.InvalidArgumentError(`${name} must be a non-negative number of milliseconds`);
  }
  return value;
}
