import assert from 'node:assert/strict';
import {it} from 'node:test';

import {getScreenshot} from '../build/lib/commands/screen.js';
import type {FlutterDriver} from '../build/lib/driver.js';

const log = {warn() {}};
const engineError = {code: -32000, message: 'Could not capture image screenshot.'};
const asDriver = (value: unknown) => value as FlutterDriver;

it('prefers the Dart VM screenshot over the native one', async (t) => {
  const native = t.mock.fn(async () => 'native');
  const driver = asDriver({
    log,
    socket: {call: async () => ({screenshot: 'vm'})},
    proxydriver: {getScreenshot: native},
  });

  assert.equal(await getScreenshot.call(driver), 'vm');
  assert.equal(native.mock.callCount(), 0);
});

it('falls back to the native screenshot when the engine cannot capture one', async () => {
  const driver = asDriver({
    log,
    socket: {call: async () => Promise.reject(engineError)},
    proxydriver: {getScreenshot: async () => 'native'},
  });

  assert.equal(await getScreenshot.call(driver), 'native');
});

it('rethrows the engine error when there is no native driver to fall back to', async () => {
  const driver = asDriver({log, socket: {call: async () => Promise.reject(engineError)}, proxydriver: null});

  await assert.rejects(getScreenshot.call(driver), engineError);
});
