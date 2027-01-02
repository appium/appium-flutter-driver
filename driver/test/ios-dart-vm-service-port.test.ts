import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import net from 'node:net';
import {afterEach, beforeEach, it, mock} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {XCUITestDriver} from 'appium-xcuitest-driver';

import {FlutterDriver} from '../lib/driver.js';
import {IosPlatform, IosSession} from '../lib/platforms/ios.js';
import type {LogMonitor} from '../lib/vm/log-monitor.js';
import {startVmServiceLogMonitor} from '../lib/vm/observatory.js';
import {FakeVmService, noopLog, tcpPort} from './server.js';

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

// Without `app`/`bundleId`, IosPlatform.start returns right after creating the XCUITest session,
// so these tests only exercise what gets forwarded to XCUITest.
const start = (caps: Capabilities, forwarded: ReturnType<typeof w3cCaps>) =>
  new IosPlatform().start({log: noopLog} as never, caps, forwarded as never);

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
const sessionOf = (caps: Capabilities, monitor: LogMonitor | null = null) => {
  const session = new IosSession(simulator as never, caps, noopLog as never);
  session.logMonitor = monitor;
  return session;
};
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

  const url = await sessionOf({maxRetryCount: 1}, monitor).resolveVmServiceUrl();
  assert.equal(url, 'ws://[::1]:51234/_token-1=/ws');
});

it('does not wait for the device log when dartVmServicePort is pinned', async () => {
  const logmon = startVmServiceLogMonitor(new EventEmitter());
  const waitForLastMatchExist = mock.method(logmon, 'waitForLastMatchExist');
  const url = await sessionOf({dartVmServicePort: 8283}, logmon).resolveVmServiceUrl();

  assert.equal(url, 'ws://127.0.0.1:8283/ws');
  assert.equal(waitForLastMatchExist.mock.callCount(), 0);
});

it('pins the port even when the device log has no VM service line and no log monitor runs', async () => {
  const url = await sessionOf({dartVmServicePort: 8283}).resolveVmServiceUrl();

  assert.equal(url, 'ws://127.0.0.1:8283/ws');
});

it('reads the VM service URL from the device log when the port is not pinned', async () => {
  const logs = new EventEmitter();
  const logmon = startVmServiceLogMonitor(logs);
  logs.emit('output', vmServiceLine('http://127.0.0.1:50123/abc=/'));

  const url = await sessionOf({maxRetryCount: 1, retryBackoffTime: 1}, logmon).resolveVmServiceUrl();

  assert.equal(url, 'ws://127.0.0.1:50123/abc=/ws');
});

it('fails when the port is not pinned and the device log has no VM service line', async () => {
  const logmon = startVmServiceLogMonitor(new EventEmitter());

  await assert.rejects(
    sessionOf({maxRetryCount: 1, retryBackoffTime: 1}, logmon).resolveVmServiceUrl(),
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
    const server = new FakeVmService({host: '127.0.0.1', port});
    await new Promise<void>((resolve) => server.on('listening', resolve));
    server.register('getVM', () => ({isolates: [{id: 'isolates/ui', name: 'main'}]}));
    server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));
    return server;
  })();
  const caps = {dartVmServicePort: port, maxRetryCount: 20, retryBackoffTime: 100};
  let server: FakeVmService | undefined;

  try {
    const session = sessionOf(caps);
    await session.connect();
    server = await vmService;
    assert.equal(session.transport.socket?.isolateId, 'isolates/ui');
    session.transport.dispose();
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

  await assert.rejects(sessionOf(caps).connect(), /Cannot connect to the Dart VM Service/);
});

it('bounds the whole pinned-port startup by the retry budget when the Flutter driver never shows up', async () => {
  const server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  server.register('getVM', () => ({isolates: [{id: 'isolates/ui', name: 'main'}]}));
  // The VM service is up, but the app has no ext.flutter.driver: isolate discovery alone retries for 15 s
  server.register('getIsolate', () => ({extensionRPCs: []}));
  const caps = {dartVmServicePort: tcpPort(server.wss), maxRetryCount: 4, retryBackoffTime: 150};
  const started = Date.now();

  try {
    await assert.rejects(sessionOf(caps).connect(), /Cannot connect to the Dart VM Service/);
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

  await assert.rejects(start(caps, w3cCaps()), /Cannot connect/);

  assert.equal(startLogCapture.mock.callCount(), 0);
  // The unfixed startup spends 5 x 2s retrying the log capture first
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

it('does not start a forwarding server when stopped during the port check', async (t) => {
  const port = await unusedPort();
  const session = new IosSession(
    {opts: {udid: 'test'}, isRealDevice: () => true} as never,
    {dartVmServicePort: port},
    noopLog as never,
  );
  t.after(() => session.stop());
  const pending = session.resolveVmServiceUrl();
  await session.stop();
  await assert.rejects(pending, /session was stopped/);
  const probe = net.createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(port, '127.0.0.1', resolve);
  });
  probe.close();
});

async function pendingForward() {
  const port = await unusedPort();
  const session = new IosSession(
    {opts: {udid: 'test'}, isRealDevice: () => true} as never,
    {dartVmServicePort: port},
    noopLog as never,
  );
  const started = Promise.withResolvers<net.Server>();
  mock.method(net.Server.prototype, 'listen', function (this: net.Server) {
    started.resolve(this);
    return this;
  });
  const pending = session.resolveVmServiceUrl();
  const server = await started.promise;
  return {session, server, pending};
}

it('cancels a pending listen during shutdown', {timeout: 3000}, async () => {
  const {session, server, pending} = await pendingForward();
  const close = mock.method(server, 'close');
  await session.stop();
  await assert.rejects(pending, /session was stopped/);
  assert.equal(close.mock.callCount(), 1);
  assert.equal(server.listenerCount('listening'), 0);
});

it('preserves the listen failure when shutdown races with the error handler', async () => {
  const {session, server, pending} = await pendingForward();
  const cause = new Error('EADDRINUSE');
  server.emit('error', cause);
  await session.stop();
  await assert.rejects(pending, (e: Error) => e.cause === cause && /Cannot listen/.test(e.message));
});

it('does not forget a replacement server when the previous listen fails', async () => {
  const {session, server, pending} = await pendingForward();
  const replacement = net.createServer();
  const close = mock.method(replacement, 'close');
  server.emit('error', new Error('EACCES'));
  Object.assign(session, {localServer: replacement});
  await assert.rejects(pending, /EACCES/);
  await session.stop();
  assert.equal(close.mock.callCount(), 1);
});

it('rejects a URL if stopped after listening but before publishing it', async () => {
  const {session, server, pending} = await pendingForward();
  server.emit('listening');
  await Promise.resolve();
  await session.stop();
  await assert.rejects(pending, /session was stopped/);
});

it('stops pinned-port polling immediately when the session is stopped', {timeout: 3000}, async () => {
  const firstAttemptFailed = Promise.withResolvers<void>();
  const log = {
    ...noopLog,
    error: () => firstAttemptFailed.resolve(),
  };
  const caps = {dartVmServicePort: await unusedPort(), maxRetryCount: 10, retryBackoffTime: 3000};
  const session = new IosSession(simulator as never, caps, log as never);
  const pending = session.connect();
  await firstAttemptFailed.promise;
  // Let connect()'s catch handler enter the backoff delay before stopping.
  await new Promise<void>((resolve) => setImmediate(resolve));
  const stoppedAt = Date.now();
  await session.stop();
  await assert.rejects(pending, /session was stopped while connecting/);
  assert.ok(Date.now() - stoppedAt < 250, 'expected pinned-port backoff delay to be aborted immediately');
});

it('stops retrying device-log capture immediately when the session is stopped', {timeout: 3000}, async () => {
  const startLogCapture = mock.fn(async () => true);
  const session = new IosSession({startLogCapture, isRealDevice: () => false} as never, {}, noopLog as never);
  const startedAt = Date.now();
  const pending = session.ensureDeviceLogCaptureStarted();
  await session.stop();
  await pending;
  assert.ok(Date.now() - startedAt < 500, 'expected log-capture retry delay to be aborted immediately');
  assert.equal(startLogCapture.mock.callCount(), 0);
  await assert.rejects(session.connect(), /session was stopped while connecting/);
});

it('stops a starting iOS session when deleteSession is called during createSession', async () => {
  const driver = new FlutterDriver({}, false);
  const stop = mock.fn(async () => {});
  driver._startingSession = {stop} as never;
  await driver.deleteSession();
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(driver._startingSession, null);
});
