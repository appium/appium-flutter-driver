import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {toW3cError} from '../../lib/error-mapping.js';
import {
  DriverCommandError,
  DriverCommandTimeoutError,
  VmConnectionClosedError,
  VmRequestTimeoutError,
} from '../../lib/errors.js';
import {decodeFinder, elementIdOf} from '../../lib/finders.js';

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('finders', () => {
  it('decode what the finder libraries encode', () => {
    const value = {finderType: 'ByText', text: 'こんにちは'};
    assert.deepEqual(decodeFinder(encode(value)), value);
    assert.deepEqual(decodeFinder(Buffer.from(JSON.stringify(value)).toString('base64')), value);
  });

  it('read W3C element objects, but not legacy ones', () => {
    const id = encode({finderType: 'ByType', type: 'Text'});
    assert.equal(elementIdOf({'element-6066-11e4-a52e-4f735466cecf': id}), id);
    assert.equal(decodeFinder({'element-6066-11e4-a52e-4f735466cecf': id})?.finderType, 'ByType');
    assert.equal(elementIdOf({ELEMENT: id}), undefined);
    assert.equal(decodeFinder({ELEMENT: id}), undefined);
    assert.equal(elementIdOf({other: id}), undefined);
  });

  it('do not take other values for finders', () => {
    for (const value of [
      '',
      'f9a5b3c2-1d0e-4f6a-9b8c-7d6e5f4a3b2c',
      encode({text: 'no finderType'}),
      encode({finderType: 3}),
      encode(['finderType']),
      encode('finderType'),
      encode(null),
      undefined,
      null,
      42,
    ]) {
      assert.equal(decodeFinder(value), undefined, String(value));
    }
  });
});

describe('error mapping', () => {
  it('maps timeouts and failures', () => {
    assert.equal((toW3cError(new DriverCommandTimeoutError('waitFor', 'late')) as Error).name, 'TimeoutError');
    assert.equal((toW3cError(new VmRequestTimeoutError('getVM', 5)) as Error).name, 'TimeoutError');
    assert.equal((toW3cError(new DriverCommandError('tap', 'x')) as Error).name, 'UnknownError');
    assert.equal((toW3cError(new VmConnectionClosedError()) as Error).name, 'UnknownError');
  });

  it('keeps the message and leaves other errors alone', () => {
    assert.match((toW3cError(new VmRequestTimeoutError('getVM', 5)) as Error).message, /getVM within 5 ms/);
    const other = new TypeError('x');
    assert.equal(toW3cError(other), other);
  });
});
