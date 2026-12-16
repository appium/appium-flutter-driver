import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {byText, byTooltip, byValueKey} from '../lib/commands/finders.js';

const decode = (finder: string) => JSON.parse(Buffer.from(finder, 'base64url').toString());

describe('finders', () => {
  it('serializes a value key by its type', () => {
    assert.deepEqual(decode(byValueKey('key')), {
      finderType: 'ByValueKey',
      keyValueString: 'key',
      keyValueType: 'String',
    });
    assert.deepEqual(decode(byValueKey(5)), {finderType: 'ByValueKey', keyValueString: 5, keyValueType: 'int'});
  });

  it('serializes a text and a tooltip', () => {
    assert.deepEqual(decode(byText('hello')), {finderType: 'ByText', text: 'hello'});
    assert.deepEqual(decode(byTooltip('hint')), {finderType: 'ByTooltipMessage', text: 'hint'});
  });

  it('serializes to base64url without padding', () => {
    const text = '???>>>~~~';
    const json = JSON.stringify({finderType: 'ByText', text});
    assert.match(
      Buffer.from(json).toString('base64'),
      /[+/=]/,
      'the input needs the characters that base64url replaces',
    );
    assert.match(byText(text), /^[A-Za-z0-9_-]+$/);
  });
});
