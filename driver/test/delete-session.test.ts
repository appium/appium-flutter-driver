import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {it, mock} from 'node:test';

import {FlutterDriver} from '../build/lib/driver.js';

// An Android session that forwarded a port for the Dart VM service.
function androidSession(removePortForward: () => Promise<void>) {
  const warnings: string[] = [];
  const proxydriver = {
    eventEmitter: new EventEmitter(),
    adb: {removePortForward: mock.fn(removePortForward)},
    deleteSession: mock.fn(async () => {}),
  };
  const driver = {
    sessionId: 'test-session' as string | null,
    internalCaps: {platformName: 'Android'},
    log: {info() {}, debug() {}, warn: (message: string) => warnings.push(message), error() {}},
    _logmon: null,
    portForwardLocalPort: '51234',
    connectedVmServiceUrl: 'ws://127.0.0.1:51234/ws' as string | null,
    proxydriver: proxydriver as typeof proxydriver | null,
    desktopChromium: undefined,
    isCommandsQueueEnabled: false,
    clearNewCommandTimeout: async () => {},
  };
  return {driver, proxydriver, warnings};
}

const deleteSession = (driver: unknown) => FlutterDriver.prototype.deleteSession.call(driver as FlutterDriver);

it('deleteSession removes the port forward and deletes the proxy session', async () => {
  const {driver, proxydriver, warnings} = androidSession(async () => {});

  await deleteSession(driver);

  assert.deepEqual(proxydriver.adb.removePortForward.mock.calls[0].arguments, ['51234']);
  assert.equal(proxydriver.deleteSession.mock.callCount(), 1);
  assert.equal(driver.proxydriver, null);
  assert.equal(driver.sessionId, null);
  assert.deepEqual(warnings, []);
});

it('deleteSession still deletes the proxy session when the port forward cannot be removed', async () => {
  const {driver, proxydriver, warnings} = androidSession(async () => {
    throw new Error("adb: error: listener 'tcp:51234' not found");
  });

  await deleteSession(driver);

  assert.equal(proxydriver.adb.removePortForward.mock.callCount(), 1);
  assert.equal(proxydriver.deleteSession.mock.callCount(), 1);
  assert.equal(driver.proxydriver, null);
  assert.equal(driver.connectedVmServiceUrl, null);
  assert.equal(driver.sessionId, null);
  assert.deepEqual(warnings, [
    "Could not remove the port forward for 51234: adb: error: listener 'tcp:51234' not found",
  ]);
});
