import {util} from 'appium/support.js';

/** A decoded finder: the JSON object the finder libraries encode into an element id. */
export type Finder = Record<string, unknown> & {finderType: string};

/** The id string of an element reference (an id or a W3C element object), if it is one; legacy `ELEMENT` objects are not. */
export function elementIdOf(input: unknown): string | undefined {
  if (typeof input === 'string') {
    return input;
  }
  const id = util.isPlainObject(input) ? input[util.W3C_WEB_ELEMENT_IDENTIFIER] : undefined;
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
