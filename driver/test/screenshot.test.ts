import assert from 'node:assert/strict';
import {it} from 'node:test';

import {getScreenshot} from '../lib/commands/screen.js';
import type {FlutterDriver} from '../lib/driver.js';
import {vmTransport} from './server.js';

const log = {debug() {}};
const engineError = {code: -32000, message: 'Could not capture image screenshot.'};
const asDriver = (value: unknown) => value as FlutterDriver;

function driverWith(socket: {
  executeSocketCommand: (args: any) => Promise<unknown>;
  call?: (method: string) => Promise<unknown>;
}) {
  return asDriver({log, _transport: vmTransport(socket)});
}

it('takes the screenshot with the Flutter driver command, which also works with Impeller', async (t) => {
  const executeSocketCommand = t.mock.fn(async () => ({isError: false, response: {data: 'driver-png'}}));
  const call = t.mock.fn(async () => Promise.reject(engineError));

  assert.equal(await getScreenshot.call(driverWith({executeSocketCommand, call})), 'driver-png');
  assert.deepEqual(executeSocketCommand.mock.calls[0].arguments, [{command: 'screenshot', format: '4'}]);
  assert.equal(call.mock.callCount(), 0);
});

it('falls back to the engine screenshot when the Flutter driver does not know the command', async () => {
  const driver = driverWith({
    executeSocketCommand: async () => ({isError: true, response: 'Unsupported command kind screenshot'}),
    call: async (method) => {
      assert.equal(method, '_flutter.screenshot');
      return {screenshot: 'engine-png'};
    },
  });

  assert.equal(await getScreenshot.call(driver), 'engine-png');
});

it('falls back to the engine screenshot when the Flutter driver command throws', async () => {
  const driver = driverWith({
    executeSocketCommand: async () => Promise.reject(new Error('boom')),
    call: async () => ({screenshot: 'engine-png'}),
  });

  assert.equal(await getScreenshot.call(driver), 'engine-png');
});

it('rethrows the engine failure when no screenshot can be taken', async () => {
  const driver = driverWith({
    executeSocketCommand: async () => ({isError: true, response: 'failed'}),
    call: async () => Promise.reject(engineError),
  });

  await assert.rejects(getScreenshot.call(driver), (e: unknown) => e === engineError);
});
