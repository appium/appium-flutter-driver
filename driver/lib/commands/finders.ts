/** A finder serialized for the Flutter driver extension: base64url of its JSON. */
export type SerializableFinder = string;

/** Finds a widget by its `ValueKey`; a number is a key of the `int` type. */
export const byValueKey = (key: string | number): SerializableFinder =>
  serialize({
    finderType: 'ByValueKey',
    keyValueString: key,
    keyValueType: typeof key === 'string' ? 'String' : 'int',
  });

/** Finds a widget by the text it shows. */
export const byText = (text: string): SerializableFinder => serialize({finderType: 'ByText', text});

/** Finds a widget by its tooltip message. */
export const byTooltip = (text: string): SerializableFinder => serialize({finderType: 'ByTooltipMessage', text});

function serialize(finder: object): SerializableFinder {
  return Buffer.from(JSON.stringify(finder)).toString('base64url');
}
