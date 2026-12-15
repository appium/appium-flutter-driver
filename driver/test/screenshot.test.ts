import assert from 'node:assert/strict';
import {it} from 'node:test';

import {getScreenshot} from '../build/lib/commands/screen.js';
import type {FlutterDriver} from '../build/lib/driver.js';

const engineError = {code: -32000, message: 'Could not capture image screenshot.'};
const asDriver = (value: unknown) => value as FlutterDriver;

it('returns the screenshot of the Dart VM', async () => {
  const driver = asDriver({socket: {call: async () => ({screenshot: 'vm'})}});

  assert.equal(await getScreenshot.call(driver), 'vm');
});

it('explains that the engine cannot capture a screenshot with Impeller, and does not fall back', async (t) => {
  const native = t.mock.fn(async () => 'native');
  const driver = asDriver({
    socket: {call: async () => Promise.reject(engineError)},
    proxydriver: {getScreenshot: native},
  });

  await assert.rejects(getScreenshot.call(driver), (e: Error) => {
    assert.match(e.message, /Could not capture image screenshot/);
    assert.match(e.message, /Impeller/);
    assert.match(e.message, /NATIVE_APP/);
    assert.equal(e.cause, engineError);
    return true;
  });
  assert.equal(native.mock.callCount(), 0);
});

it('rethrows any other Dart VM failure unchanged', async () => {
  const failure = new Error('No Dart VM reply');
  const driver = asDriver({socket: {call: async () => Promise.reject(failure)}});

  await assert.rejects(getScreenshot.call(driver), (e: unknown) => e === failure);
});
