/** A decoded finder: the JSON object the finder libraries encode into an element id. */
export type Finder = Record<string, unknown> & {finderType: string};

const W3C_ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const LEGACY_ELEMENT = 'ELEMENT';

/** The id string of an element reference (an id or a W3C/legacy element object), if it is one. */
export function elementIdOf(input: unknown): string | undefined {
  if (typeof input === 'string') {
    return input;
  }
  if (input && typeof input === 'object') {
    const id = (input as Record<string, unknown>)[W3C_ELEMENT] ?? (input as Record<string, unknown>)[LEGACY_ELEMENT];
    return typeof id === 'string' ? id : undefined;
  }
  return undefined;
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
