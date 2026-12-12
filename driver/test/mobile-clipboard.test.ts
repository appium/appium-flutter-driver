import assert from 'node:assert/strict';
import {it} from 'node:test';

import {errors} from 'appium/driver.js';

import {getClipboard, setClipboard} from '../build/lib/commands/clipboard.js';
import type {FlutterDriver} from '../build/lib/driver.js';

it('returns the native clipboard payload, including an empty clipboard', async () => {
  for (const value of ['YQ==', '']) {
    const driver = {proxydriver: {getClipboard: async () => value}} as unknown as FlutterDriver;
    assert.equal(await getClipboard.call(driver, 'plaintext'), value);
  }
});

it('validates clipboard writes before forwarding and preserves binary content', async () => {
  const writes: unknown[][] = [];
  const driver = {
    proxydriver: {setClipboard: async (...args: unknown[]) => writes.push(args)},
  } as unknown as FlutterDriver;
  for (const [value, type] of [
    ['!!!', 'image'],
    ['/w==', 'plaintext'],
    ['=', 'plaintext'],
    [' \t\n', 'plaintext'],
    ['YQ=', 'plaintext'],
    ['YR', 'plaintext'],
  ]) {
    await assert.rejects(setClipboard.call(driver, value, type), errors.InvalidArgumentError);
  }
  for (const [value, type] of [
    ['', 'plaintext'],
    ['YQ', 'plaintext'],
    ['Y Q==\n', 'plaintext'],
    ['/w==', 'image'],
    ['YQ==', 'url'],
  ]) {
    await setClipboard.call(driver, value, type);
  }
  assert.deepEqual(writes, [
    ['', 'plaintext'],
    ['YQ==', 'plaintext'],
    ['YQ==', 'plaintext'],
    ['/w==', 'image'],
    ['YQ==', 'url'],
  ]);
});
