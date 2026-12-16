/** A finder serialized for the Flutter driver extension: base64url of its JSON. */
export type SerializableFinder = string;

/** A finder as an object, before it is serialized. */
export interface RawFinder {
  finderType: string;
  [key: string]: unknown;
}

/** Finds a widget by its `ValueKey`; a number is a key of the `int` type. */
export const byValueKey = (key: string | number): SerializableFinder =>
  serializeFinder({
    finderType: 'ByValueKey',
    keyValueString: key,
    keyValueType: typeof key === 'string' ? 'String' : 'int',
  });

/** Finds a widget by the text it shows. */
export const byText = (text: string): SerializableFinder => serializeFinder({finderType: 'ByText', text});

/** Finds a widget by its tooltip message. */
export const byTooltip = (text: string): SerializableFinder => serializeFinder({finderType: 'ByTooltipMessage', text});

/** Serializes a finder object. */
export function serializeFinder(finder: RawFinder): SerializableFinder {
  return Buffer.from(JSON.stringify(finder)).toString('base64url');
}
