import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import net from 'node:net';
import {afterEach, it, mock} from 'node:test';

import {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import {XCUITestDriver} from 'appium-xcuitest-driver';

import {AndroidPlatform} from '../lib/platforms/android.js';
import {deviceTools} from '../lib/platforms/ios-device.js';
import {IosPlatform} from '../lib/platforms/ios.js';
import {noopLog, tcpPort} from './server.js';

const w3cCaps = () => ({alwaysMatch: {}, firstMatch: [{}]}) as never;

afterEach(() => mock.restoreAll());

/** A device log that already announces a VM service nobody listens on. */
function announcedLog(port: number) {
  const logs = new EventEmitter();
  const announce = () =>
    logs.emit('output', {
      timestamp: Date.now(),
      level: 'I',
      message: `flutter: The Dart VM service is listening on http://127.0.0.1:${port}/`,
    });
  return {logs, announce};
}

async function unusedPort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = tcpPort(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

const isListening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => resolve(true));
    socket.once('error', () => resolve(false));
    socket.once('connect', () => socket.destroy());
  });

it('releases the Android port forward and the log monitor when the VM connection fails at startup', async () => {
  const port = await unusedPort();
  const {logs, announce} = announcedLog(port);
  const adb = {
    adbExec: mock.fn(async () => ''),
    curDeviceId: 'device',
    getForwardList: async () => [`device tcp:${port} tcp:${port}`],
    removePortForward: mock.fn(async () => {}),
  };
  mock.method(AndroidUiautomator2Driver.prototype, 'createSession', async function (this: any) {
    this.adb = adb;
    this.eventEmitter.emit('syslogStarted', logs);
    announce();
  });

  await assert.rejects(
    new AndroidPlatform().start({log: noopLog} as never, {appPackage: 'com.example.app', maxRetryCount: 1}, w3cCaps()),
    /Cannot connect/,
  );

  assert.deepEqual(adb.adbExec.mock.calls[0].arguments, [['forward', '--no-rebind', `tcp:${port}`, `tcp:${port}`]]);
  assert.deepEqual(adb.removePortForward.mock.calls[0].arguments, [`${port}`]);
  assert.equal(logs.listenerCount('output'), 0, 'the log monitor is stopped');
});

it('releases the iOS local forwarding server and the log monitor when the VM connection fails at startup', async () => {
  const forwardingPort = await unusedPort();
  const {logs, announce} = announcedLog(forwardingPort + 1);
  mock.method(XCUITestDriver.prototype, 'createSession', async function (this: any) {
    this.eventEmitter.emit('syslogStarted', logs);
    announce();
  });
  mock.method(XCUITestDriver.prototype, 'isRealDevice', () => true);
  // The device refuses the connection, so the WebSocket through the local server fails
  mock.method(deviceTools, 'connectPort', async () => {
    throw new Error('no device');
  });

  const caps = {bundleId: 'com.example.app', forwardingPort, maxRetryCount: 1};
  await assert.rejects(new IosPlatform().start({log: noopLog} as never, caps, w3cCaps()), /Cannot connect/);

  assert.equal(await isListening(forwardingPort), false, 'the local forwarding server is closed');
  assert.equal(logs.listenerCount('output'), 0, 'the log monitor is stopped');
});

it('deletes the started Android proxy once and preserves the conflict on a port owned by another device', async () => {
  const conflict = new Error('cannot rebind existing socket');
  const adb = {
    adbExec: async () => {
      throw conflict;
    },
    curDeviceId: 'device',
    getForwardList: async () => ['other tcp:9999 tcp:43210'],
    removePortForward: mock.fn(async () => {}),
  };
  const create = mock.method(AndroidUiautomator2Driver.prototype, 'createSession', async function (this: any) {
    this.adb = adb;
  });
  const remove = mock.method(AndroidUiautomator2Driver.prototype, 'deleteSession', async () => {
    throw new Error('proxy cleanup failed');
  });
  const caps = {
    appPackage: 'com.example.app',
    observatoryWsUri: 'ws://127.0.0.1:43210/ws',
    skipPortForward: false,
    forwardingPort: 9999,
  };
  await assert.rejects(
    new AndroidPlatform().start({log: noopLog} as never, caps, w3cCaps()),
    (err) => err === conflict,
  );
  assert.equal(create.mock.callCount(), 1);
  assert.equal(remove.mock.callCount(), 1);
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});
