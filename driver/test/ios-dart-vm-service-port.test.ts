import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import net from 'node:net';
import {afterEach, beforeEach, it, mock} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {XCUITestDriver} from 'appium-xcuitest-driver';
import {Server} from 'rpc-websockets';

import {FlutterDriver} from '../build/lib/driver.js';
import {connectIOSSession, getObservatoryWsUri, startIOSSession} from '../build/lib/sessions/ios.js';
import {startVmServiceLogMonitor} from '../build/lib/sessions/observatory.js';
import {noopLog, tcpPort} from './server.js';

type Capabilities = Record<string, unknown>;
const w3cCaps = (alwaysMatch: Capabilities = {}, firstMatch: Capabilities[] = [{}]) => ({alwaysMatch, firstMatch});

let forwardedArgs: unknown[];

beforeEach(() => {
  forwardedArgs = [];
  mock.method(XCUITestDriver.prototype, 'createSession', async (...args: unknown[]) => {
    forwardedArgs = args;
  });
});

afterEach(() => mock.restoreAll());

// Without `app`/`bundleId`, startIOSSession returns right after creating the XCUITest session,
// so these tests only exercise what gets forwarded to XCUITest.
const start = (caps: Capabilities, ...args: unknown[]) => startIOSSession.call({log: noopLog}, caps, ...args);

it('forwards the injected VM service flags to XCUITest', async () => {
  const caps = {dartVmServicePort: 9123, processArguments: {args: ['--foo'], env: {A: '1'}}};
  const forwarded = w3cCaps({'appium:dartVmServicePort': 9123}, [
    {'appium:processArguments': {args: ['--foo'], env: {A: '1'}}},
  ]);

  await start(caps, forwarded);

  assert.deepEqual(forwardedArgs, [forwarded]);
  assert.deepEqual(forwarded.alwaysMatch['appium:processArguments'], {
    args: ['--foo', '--vm-service-port=9123', '--disable-service-auth-codes'],
    env: {A: '1'},
  });
  assert.deepEqual(forwarded.firstMatch, [{}]);
});

it('replaces a user-supplied --vm-service-port with the capability value', async () => {
  const caps = {dartVmServicePort: 9123, processArguments: {args: ['--vm-service-port=1']}};
  const forwarded = w3cCaps();

  await start(caps, forwarded);

  assert.equal(forwardedArgs[0], forwarded);
  assert.deepEqual(forwarded.alwaysMatch['appium:processArguments'], {
    args: ['--vm-service-port=9123', '--disable-service-auth-codes'],
  });
});

it('forwards the W3C caps unchanged when dartVmServicePort is not set', async () => {
  const forwarded = w3cCaps({'appium:app': 'x'});

  await start({}, forwarded);

  assert.deepEqual(forwardedArgs[0], w3cCaps({'appium:app': 'x'}));
});

it('gives XCUITest its own copy of the session capabilities', async () => {
  mock.method(XCUITestDriver.prototype, 'deleteSession', async () => {});
  const requested = w3cCaps({platformName: 'iOS', 'appium:dartVmServicePort': 9123});
  const driver = new FlutterDriver({}, false);

  try {
    await driver.createSession(requested);

    const [forwarded] = forwardedArgs as [ReturnType<typeof w3cCaps>];
    assert.notEqual(forwarded, requested);
    assert.deepEqual(forwarded.alwaysMatch['appium:processArguments'], {
      args: ['--vm-service-port=9123', '--disable-service-auth-codes'],
    });
    assert.deepEqual(requested, w3cCaps({platformName: 'iOS', 'appium:dartVmServicePort': 9123}));
  } finally {
    await driver.deleteSession();
  }
});

const simulator = {isRealDevice: () => false};
const vmServiceLine = (url: string) => ({
  timestamp: 0,
  level: 'INFO',
  message: `flutter: The Dart VM service is listening on ${url}`,
});

it('does not restore a VM service URL emitted just before reset', async () => {
  const logs = new EventEmitter();
  const monitor = startVmServiceLogMonitor(logs);
  logs.emit('output', vmServiceLine('http://127.0.0.1:51234/old=/'));
  monitor.reset();
  // Let any pending filter callback run before checking the reset.
  await Promise.resolve();
  assert.equal(monitor.lastMatch, null);

  const fresh = vmServiceLine('http://127.0.0.1:51235/new=/');
  logs.emit('output', fresh);
  assert.equal(monitor.lastMatch, fresh);
});

it('keeps the Dart 3 VM service URL when unrelated or obsolete log lines follow it', async () => {
  const logs = new EventEmitter();
  const monitor = startVmServiceLogMonitor(logs);
  logs.emit('output', vmServiceLine('http://[::1]:51234/_token-1=/'));
  for (const message of [
    'Observatory listening on http://127.0.0.1:1234/',
    'An Observatory debugger and profiler on iPhone is available at: http://127.0.0.1:5678/',
    'The Dart VM service is listening on http://localhost:99999/',
  ]) {
    logs.emit('output', {timestamp: 0, level: 'INFO', message});
  }

  const url = await getObservatoryWsUri.call({log: noopLog, _logmon: monitor}, simulator, {maxRetryCount: 1});
  assert.equal(url, 'ws://[::1]:51234/_token-1=/ws');
});

it('does not wait for the device log when dartVmServicePort is pinned', async () => {
  const logmon = startVmServiceLogMonitor(new EventEmitter());
  const waitForLastMatchExist = mock.method(logmon, 'waitForLastMatchExist');
  const driver = {log: noopLog, _logmon: logmon};

  const url = await getObservatoryWsUri.call(driver, simulator, {dartVmServicePort: 8283});

  assert.equal(url, 'ws://127.0.0.1:8283/ws');
  assert.equal(waitForLastMatchExist.mock.callCount(), 0);
});

it('pins the port even when the device log has no VM service line and no log monitor runs', async () => {
  const url = await getObservatoryWsUri.call({log: noopLog, _logmon: null}, simulator, {dartVmServicePort: 8283});

  assert.equal(url, 'ws://127.0.0.1:8283/ws');
});

it('reads the VM service URL from the device log when the port is not pinned', async () => {
  const logs = new EventEmitter();
  const logmon = startVmServiceLogMonitor(logs);
  logs.emit('output', vmServiceLine('http://127.0.0.1:50123/abc=/'));

  const url = await getObservatoryWsUri.call({log: noopLog, _logmon: logmon}, simulator, {
    maxRetryCount: 1,
    retryBackoffTime: 1,
  });

  assert.equal(url, 'ws://127.0.0.1:50123/abc=/ws');
});

it('fails when the port is not pinned and the device log has no VM service line', async () => {
  const logmon = startVmServiceLogMonitor(new EventEmitter());

  await assert.rejects(
    getObservatoryWsUri.call({log: noopLog, _logmon: logmon}, simulator, {maxRetryCount: 1, retryBackoffTime: 1}),
    /No Dart VM Service URL/,
  );
});

async function unusedPort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = tcpPort(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

it('waits for a pinned port the engine has not opened yet', async () => {
  const port = await unusedPort();
  const vmService = (async () => {
    // The app is launched, but Flutter opens its VM service a moment later
    await delay(400);
    const server = new Server({host: '127.0.0.1', port});
    await new Promise<void>((resolve) => server.on('listening', resolve));
    server.register('getVM', () => ({isolates: [{id: 'isolates/ui', name: 'main'}]}), '/ws');
    server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');
    return server;
  })();
  const caps = {dartVmServicePort: port, maxRetryCount: 20, retryBackoffTime: 100};
  let server: Server | undefined;

  try {
    const socket = await connectIOSSession.call({log: noopLog}, {isRealDevice: () => false}, caps);
    server = await vmService;
    assert.equal(socket.isolateId, 'isolates/ui');
    socket.dispose();
  } finally {
    server ??= await vmService;
    for (const client of server.wss.clients) {
      client.terminate();
    }
    await server.close();
  }
});

it('gives up on a pinned port that never opens after the retry budget', async () => {
  const caps = {dartVmServicePort: await unusedPort(), maxRetryCount: 2, retryBackoffTime: 100};

  await assert.rejects(
    connectIOSSession.call({log: noopLog}, {isRealDevice: () => false}, caps),
    /Cannot connect to the Dart VM Service/,
  );
});

it('bounds the whole pinned-port startup by the retry budget when the Flutter driver never shows up', async () => {
  const server = new Server({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  server.register('getVM', () => ({isolates: [{id: 'isolates/ui', name: 'main'}]}), '/ws');
  // The VM service is up, but the app has no ext.flutter.driver: isolate discovery alone retries for 15 s
  server.register('getIsolate', () => ({extensionRPCs: []}), '/ws');
  const caps = {dartVmServicePort: tcpPort(server.wss), maxRetryCount: 4, retryBackoffTime: 150};
  const started = Date.now();

  try {
    await assert.rejects(
      connectIOSSession.call({log: noopLog}, {isRealDevice: () => false}, caps),
      /Cannot connect to the Dart VM Service/,
    );
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  } finally {
    for (const client of server.wss.clients) {
      client.terminate();
    }
    await server.close();
  }
});

it('does not retry the device-log capture when the port is pinned', async () => {
  mock.method(XCUITestDriver.prototype, 'isRealDevice', () => false);
  const startLogCapture = mock.method(XCUITestDriver.prototype, 'startLogCapture', async () => true);
  const caps = {app: 'app.zip', dartVmServicePort: await unusedPort(), maxRetryCount: 1, retryBackoffTime: 100};
  const started = Date.now();

  await assert.rejects(startIOSSession.call({log: noopLog}, caps, w3cCaps()), /Cannot connect/);

  assert.equal(startLogCapture.mock.callCount(), 0);
  // The unfixed startup spends 5 x 2s retrying the log capture first
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});
