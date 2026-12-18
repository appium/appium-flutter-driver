import {encode} from './base64url.js';
import {deserialize} from './deserializer.js';

// @todo consider using protobuf
function serialize(obj: object) {
  return encode(JSON.stringify(obj));
}

export type SerializableFinder = string;
export type Pattern = string | RegExp;

// Flutter decodes each nested finder as Map<String, String>.
function nestedFinder(id: SerializableFinder): string {
  const values = Object.entries(deserialize(id)).map(([key, value]) => [key, String(value)]);
  return JSON.stringify(Object.fromEntries(values));
}

export const ancestor = (args: {
  of: SerializableFinder;
  matching: SerializableFinder;
  matchRoot?: boolean;
  firstMatchOnly?: boolean;
}) => {
  const {of, matching, matchRoot = false, firstMatchOnly = false} = args;
  return serialize({
    finderType: `Ancestor`,
    firstMatchOnly: `${firstMatchOnly}`,
    matchRoot: `${matchRoot}`,
    of: nestedFinder(of),
    matching: nestedFinder(matching),
  });
};

/** Flutter accepts the pattern source only. JavaScript RegExp flags are ignored. */
export const bySemanticsLabel = (label: Pattern) =>
  serialize({
    finderType: `BySemanticsLabel`,
    isRegExp: label instanceof RegExp ? true : false,
    label: label instanceof RegExp ? label.source : label,
  });

export const byTooltip = (text: string) =>
  serialize({
    finderType: `ByTooltipMessage`,
    text,
  });

export const byType = (type: string) =>
  serialize({
    finderType: `ByType`,
    type,
  });

export const byValueKey = (key: string | number) =>
  serialize({
    finderType: `ByValueKey`,
    keyValueString: key,
    keyValueType: typeof key === `string` ? `String` : `int`,
  });

export const descendant = (args: {
  of: SerializableFinder;
  matching: SerializableFinder;
  matchRoot?: boolean;
  firstMatchOnly?: boolean;
}) => {
  const {of, matching, matchRoot = false, firstMatchOnly = false} = args;
  return serialize({
    finderType: `Descendant`,
    firstMatchOnly: `${firstMatchOnly}`,
    matchRoot: `${matchRoot}`,
    of: nestedFinder(of),
    matching: nestedFinder(matching),
  });
};

export const pageBack = () =>
  serialize({
    finderType: `PageBack`,
  });

export const byText = (text: string) =>
  serialize({
    finderType: `ByText`,
    text,
  });
