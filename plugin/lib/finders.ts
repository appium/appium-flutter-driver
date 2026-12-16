import type {Element} from '@appium/types';
import {util} from 'appium/support.js';

/** A decoded finder: the JSON object the finder libraries encode into an element id. */
export type Finder = Record<string, unknown> & {finderType: string};

/** The id string of an element reference (an id or a W3C/legacy element object), if it is one. */
export function elementIdOf(input: unknown): string | undefined {
  const id = util.unwrapElement(input as string | Element);
  return typeof id === 'string' ? id : undefined;
}

/** Decodes a finder id (base64url JSON); anything else, such as a host driver's element id, gives `undefined`. */
export function decodeFinder(input: unknown): Finder | undefined {
  const id = elementIdOf(input);
  if (!id) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(Buffer.from(id, 'base64').toString('utf8'));
    return value && typeof value === 'object' && typeof (value as Finder).finderType === 'string'
      ? (value as Finder)
      : undefined;
  } catch {
    return undefined;
  }
}
