import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {byText, byTooltip, byValueKey, type RawFinder, serializeFinder} from './finders.js';

export type FinderInput =
  | {key: string}
  | {text: string}
  | {label: string}
  | RawFinder
  | string // an already serialized finder
  | {getRawFinder: () => RawFinder}; // FlutterElement-like input

// Type guards
const isRawFinder = (input: any): input is RawFinder =>
  input && typeof input === 'object' && typeof input.finderType === 'string';

const isFlutterElementLike = (input: any): input is {getRawFinder: () => RawFinder} =>
  input && typeof input === 'object' && typeof input.getRawFinder === 'function';

// Convert FinderInput to base64 string
function getFinderBase64(input: FinderInput): string {
  if (typeof input === 'string') {
    return input; // already base64
  }

  if (isFlutterElementLike(input)) {
    return serializeFinder(input.getRawFinder());
  }

  if (isRawFinder(input)) {
    return serializeFinder(input);
  }

  if (input && typeof input === 'object') {
    if ('key' in input) {
      return byValueKey(input.key);
    }

    if ('text' in input) {
      return byText(input.text);
    }

    if ('label' in input) {
      return byTooltip(input.label);
    }
  }

  throw new errors.InvalidArgumentError(
    'Invalid finder input: must provide key, text, label, raw finder, or FlutterElement',
  );
}

// Generic helper to wrap assert commands
async function executeAssertion(
  driver: FlutterDriverHost,
  command: string,
  input: FinderInput,
  timeout = 5000,
  extraArgs: object = {},
): Promise<void> {
  const base64 = getFinderBase64(input);
  try {
    await driver._executeElementCommand(command, base64, {
      timeout,
      ...extraArgs,
    });
  } catch (err) {
    throw new Error(`Assertion failed on command "${command}" within ${timeout}ms\n${err}`, {
      cause: err,
    });
  }
}

// Exported assertion commands
export const assertVisible = async (driver: FlutterDriverHost, input: FinderInput, timeout = 5000): Promise<void> =>
  await executeAssertion(driver, 'waitFor', input, timeout, {visible: true});

export const assertNotVisible = async (driver: FlutterDriverHost, input: FinderInput, timeout = 5000): Promise<void> =>
  await executeAssertion(driver, 'waitForAbsent', input, timeout);

export const assertTappable = async (driver: FlutterDriverHost, input: FinderInput, timeout = 5000): Promise<void> =>
  await executeAssertion(driver, 'waitForTappable', input, timeout);
