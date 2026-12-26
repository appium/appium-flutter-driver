import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import net from 'node:net';
import {afterEach, it, mock} from 'node:test';

import {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import {XCUITestDriver} from 'appium-xcuitest-driver';

import {AndroidPlatform, AndroidSession} from '../lib/platforms/android.js';
import {deviceTools} from '../lib/platforms/ios-device.js';
import {IosPlatform} from '../lib/platforms/ios.js';
import {noopLog, tcpPort, withForward} from './server.js';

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
    curDeviceId: 'device',
    getForwardList: async () => [`device tcp:${port} tcp:${port}`],
    forwardPort: mock.fn(async () => {}),
    removePortForward: mock.fn(async () => {}),
  };
  const remove = mock.method(AndroidUiautomator2Driver.prototype, 'deleteSession', async () => {});
  mock.method(AndroidUiautomator2Driver.prototype, 'createSession', async function (this: any) {
    this.adb = withForward(adb);
    this.eventEmitter.emit('syslogStarted', logs);
    announce();
  });

  await assert.rejects(
    new AndroidPlatform().start({log: noopLog} as never, {appPackage: 'com.example.app', maxRetryCount: 1}, w3cCaps()),
    /Cannot connect/,
  );

  assert.equal(remove.mock.callCount(), 1);
  assert.deepEqual(adb.forwardPort.mock.calls[0].arguments, [`${port}`, `${port}`]);
  assert.deepEqual(adb.removePortForward.mock.calls[0].arguments, [`${port}`]);
  assert.equal(logs.listenerCount('output'), 0, 'the log monitor is stopped');
});

it('releases the iOS local forwarding server and the log monitor when the VM connection fails at startup', async () => {
  const forwardingPort = await unusedPort();
  const {logs, announce} = announcedLog(forwardingPort + 1);
  const remove = mock.method(XCUITestDriver.prototype, 'deleteSession', async () => {});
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

  assert.equal(remove.mock.callCount(), 1);
  assert.equal(await isListening(forwardingPort), false, 'the local forwarding server is closed');
  assert.equal(logs.listenerCount('output'), 0, 'the log monitor is stopped');
});

it('leaves cleanup of a rejected native createSession to the native driver', async () => {
  const failure = new Error('native startup failed');
  mock.method(AndroidUiautomator2Driver.prototype, 'createSession', async () => {
    throw failure;
  });
  const remove = mock.method(AndroidUiautomator2Driver.prototype, 'deleteSession', async () => {});
  await assert.rejects(new AndroidPlatform().start({log: noopLog} as never, {}, w3cCaps()), failure);
  assert.equal(remove.mock.callCount(), 0);
});

it('skips native deletion when XCUITest rejects session creation', async () => {
  const failure = new Error('native startup failed');
  mock.method(XCUITestDriver.prototype, 'createSession', async () => {
    throw failure;
  });
  const remove = mock.method(XCUITestDriver.prototype, 'deleteSession', async () => {});
  await assert.rejects(new IosPlatform().start({log: noopLog} as never, {}, w3cCaps()), failure);
  assert.equal(remove.mock.callCount(), 0);
});

it('keeps the startup error when both ordered rollback steps fail', async () => {
  const failure = new Error('VM startup failed');
  const calls: string[] = [];
  mock.method(AndroidUiautomator2Driver.prototype, 'createSession', async () => {});
  mock.method(AndroidSession.prototype, 'connect', async () => {
    throw failure;
  });
  mock.method(AndroidSession.prototype, 'stop', async () => {
    calls.push('stop');
    throw new Error('offline');
  });
  mock.method(AndroidUiautomator2Driver.prototype, 'deleteSession', async () => {
    calls.push('delete');
    throw new Error('gone');
  });
  await assert.rejects(
    new AndroidPlatform().start({log: noopLog} as never, {appPackage: 'test'}, w3cCaps()),
    (e) => e === failure,
  );
  assert.deepEqual(calls, ['stop', 'delete']);
});

it('bounds each rollback step independently', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const started = Promise.withResolvers<void>();
  const warnings: string[] = [];
  const hang = Promise.withResolvers<void>();
  const session = new AndroidSession(
    {
      deleteSession: () => {
        started.resolve();
        return hang.promise;
      },
    } as never,
    {},
    {...noopLog, warn: (msg: string) => warnings.push(msg)} as never,
  );
  mock.method(session, 'stop', () => hang.promise);
  const result = session.rollbackStart(true);
  t.mock.timers.tick(10000);
  await started.promise;
  assert.equal(warnings.length, 1);
  t.mock.timers.tick(10000);
  await result;
  assert.equal(warnings.length, 2);
  for (const warning of warnings) {
    assert.match(warning, /still running after 10000 ms.*background/);
  }
  hang.reject(new Error('late rejection'));
});
