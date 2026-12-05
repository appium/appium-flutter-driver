import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import net from 'node:net';
import {it, mock} from 'node:test';

import {utilities} from 'appium-ios-device';
import {errors} from 'appium/driver.js';
import {Server} from 'rpc-websockets';

import {driverShouldDoProxyCmd} from '../build/lib/commands/context.js';
import {FlutterDriver} from '../build/lib/driver.js';
import {LogMonitor} from '../build/lib/sessions/log-monitor.js';
import {extractObservatoryUrl} from '../build/lib/sessions/observatory.js';
import {tcpPort} from './server.js';

const noopLog = {info() {}, debug() {}, warn() {}, error() {}, errorWithException() {}};

// Records the order of proxy calls and newCommandTimeout changes.
function fakeDriver() {
  const events: string[] = [];
  const internalCaps: Partial<FlutterDriver['internalCaps']> = {platformName: 'iOS'};
  return {
    events,
    sessionId: 'test-session',
    isCommandsQueueEnabled: true,
    commandsQueueGuard: {
      queues: {},
      acquire: async (_key: string, fn: () => Promise<unknown>) => await fn(),
    },
    eventEmitter: new EventEmitter(),
    _eventHistory: {commands: []},
    log: noopLog,
    currentContext: 'FLUTTER',
    internalCaps,
    _logmon: null as LogMonitor | null,
    socket: null as FlutterDriver['socket'],
    localServer: null as FlutterDriver['localServer'],
    connectedVmServiceUrl: null as string | null,
    proxydriver: {
      opts: {} as {udid?: string},
      executeCommand: mock.fn(async () => {
        events.push('proxy');
      }),
      activateApp: mock.fn(async () => events.push('activateApp')),
      isRealDevice: () => false,
    },
    clearNewCommandTimeout: async () => events.push('clearTimeout'),
    startNewCommandTimeout: async () => events.push('startTimeout'),
    driverShouldDoProxyCmd,
    activateApp: FlutterDriver.prototype.activateApp,
  };
}

function createLogMonitor(emitter = new EventEmitter()) {
  const logmon = new LogMonitor(emitter, async (entry) => Boolean(extractObservatoryUrl(entry)));
  logmon.start();
  return {emitter, logmon};
}

// The reconnect that follows the launch fails right away here because no device-log monitor
// was started, which shows that the driver tried to re-attach to the Dart VM.
it('forwards mobile: launchApp to XCUITest from the FLUTTER context and reconnects', async () => {
  const driver = fakeDriver();
  const params = {bundleId: 'com.example.app', arguments: ['--vm-service-port=9123']};

  await assert.rejects(
    FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: launchApp', [params]),
    /mandatory syslog service/,
  );

  assert.deepEqual(driver.proxydriver.executeCommand.mock.calls[0].arguments, [
    'execute',
    'mobile: launchApp',
    [params],
  ]);
});

it('skips the reconnect for mobile: launchApp when skipAttachObservatoryUrl is set', async () => {
  const driver = fakeDriver();

  await FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: launchApp', [
    {bundleId: 'com.example.app', skipAttachObservatoryUrl: true},
  ]);

  assert.equal(driver.proxydriver.executeCommand.mock.callCount(), 1);
});

// The reconnect can wait for the observatory URL far longer than newCommandTimeout, so the
// timeout must be paused for the whole command and restarted even when the reconnect fails.
it('pauses newCommandTimeout while launching and reconnecting', async () => {
  const driver = fakeDriver();

  await assert.rejects(
    FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: activateApp', [
      {bundleId: 'com.example.app'},
    ]),
    /mandatory syslog service/,
  );

  assert.deepEqual(driver.events, ['clearTimeout', 'proxy', 'startTimeout']);
});

it('pauses newCommandTimeout during activateApp and reuses the active observatory URL when resuming from background', async () => {
  const server = new Server({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  const port = tcpPort(server.wss);
  server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}), '/ws');
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');

  const driver = fakeDriver();
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: `flutter: The Dart VM service is listening on http://127.0.0.1:${port}/`,
  });
  await new Promise((resolve) => setImmediate(resolve));

  try {
    await FlutterDriver.prototype.executeCommand.call(driver, 'activateApp', 'com.example.app');
    assert.equal(driver.connectedVmServiceUrl, `ws://127.0.0.1:${port}/ws`);
    assert.equal(driver.socket?.isolateId, 'isolates/1');
    assert.deepEqual(driver.events, ['clearTimeout', 'activateApp', 'startTimeout']);
  } finally {
    driver.socket?.close();
    await server.close();
  }
});

it('falls back to waiting for a new observatory log when the previous URL is dead on activateApp', async () => {
  const driver = fakeDriver();
  driver.internalCaps = {platformName: 'iOS', maxRetryCount: 2, retryBackoffTime: 10};
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: 'flutter: The Dart VM service is listening on http://127.0.0.1:1/dead=/',
  });
  await new Promise((resolve) => setImmediate(resolve));

  setTimeout(() => {
    emitter.emit('output', {
      timestamp: Date.now(),
      level: 'I',
      message: 'flutter: The Dart VM service is listening on http://127.0.0.1:2/fresh=/',
    });
  }, 5);

  await assert.rejects(
    FlutterDriver.prototype.activateApp.call(driver, 'com.example.app'),
    /Cannot connect to the Dart Observatory URL ws:\/\/127\.0\.0\.1:2\/fresh=\/ws/,
  );

  assert.equal(driver.connectedVmServiceUrl, 'ws://127.0.0.1:2/fresh=/ws');
});

it('captures a new observatory URL emitted while mobile: launchApp is executing', async () => {
  const driver = fakeDriver();
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: 'flutter: The Dart VM service is listening on http://127.0.0.1:1/old=/',
  });
  await new Promise((resolve) => setImmediate(resolve));

  driver.proxydriver.executeCommand = mock.fn(async () => {
    driver.events.push('proxy');
    emitter.emit('output', {
      timestamp: Date.now(),
      level: 'I',
      message: 'flutter: The Dart VM service is listening on http://127.0.0.1:2/new=/',
    });
    await new Promise((resolve) => setImmediate(resolve));
  });

  await assert.rejects(
    FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: launchApp', [
      {bundleId: 'com.example.app'},
    ]),
    /Cannot connect to the Dart Observatory URL ws:\/\/127\.0\.0\.1:2\/new=\/ws/,
  );

  assert.equal(driver.connectedVmServiceUrl, 'ws://127.0.0.1:2/new=/ws');
});

it('closes existing socket and forwarding connections before restarting localServer on real iOS device activateApp', async () => {
  const server = new Server({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  const remotePort = tcpPort(server.wss);
  server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}), '/ws');
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');

  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const forwardingPort = tcpPort(probe);
  await new Promise((resolve) => probe.close(resolve));

  const connectPortMock = mock.method(utilities, 'connectPort', async (_udid: string, targetPort: number) => {
    const sock = net.connect(Number(targetPort), '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      sock.once('connect', resolve);
      sock.once('error', reject);
    });
    return sock;
  });

  const driver = fakeDriver();
  driver.internalCaps = {platformName: 'iOS', forwardingPort};
  driver.proxydriver.isRealDevice = () => true;
  driver.proxydriver.opts = {udid: 'real-device-udid'};

  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: `flutter: The Dart VM service is listening on http://127.0.0.1:${remotePort}/`,
  });
  await new Promise((resolve) => setImmediate(resolve));

  try {
    // Initial connection sets up driver.localServer and a live WebSocket through it
    await FlutterDriver.prototype.activateApp.call(driver, 'com.example.app');
    const firstServer = driver.localServer;
    const firstSocket = driver.socket;
    assert.ok(firstServer);
    assert.ok(firstSocket);
    assert.equal(driver.connectedVmServiceUrl, `ws://127.0.0.1:${forwardingPort}/ws`);

    // Second activateApp with no new log line while the first connection is still alive
    await FlutterDriver.prototype.activateApp.call(driver, 'com.example.app');
    assert.ok(driver.localServer);
    assert.notEqual(driver.localServer, firstServer);
    assert.ok(driver.socket);
    assert.notEqual(driver.socket, firstSocket);
    assert.equal(driver.connectedVmServiceUrl, `ws://127.0.0.1:${forwardingPort}/ws`);
    assert.ok(connectPortMock.mock.callCount() >= 2);
  } finally {
    connectPortMock.mock.restore();
    driver.socket?.close();
    driver.localServer?.close();
    await server.close();
  }
});

it('normalizes mobile extension names for lifecycle and other native commands', async () => {
  const driver = fakeDriver();
  driver.currentContext = 'NATIVE_APP';
  for (const method of ['activateApp', 'launchApp', 'terminateApp', 'deviceInfo']) {
    const params = [{skipAttachObservatoryUrl: true}];
    for (const space of ['', ' ', '   ']) {
      await FlutterDriver.prototype.executeCommand.call(driver, 'execute', `mobile:${space}${method}`, params);
      assert.deepEqual(driver.proxydriver.executeCommand.mock.calls.at(-1)?.arguments, [
        'execute',
        `mobile: ${method}`,
        params,
      ]);
    }
  }
});

it('leaves mobile-prefixed text in regular command arguments untouched', async () => {
  const driver = fakeDriver();
  driver.currentContext = 'NATIVE_APP';
  await FlutterDriver.prototype.executeCommand.call(driver, 'setValue', 'mobile:terminateApp', 'element');
  assert.deepEqual(driver.proxydriver.executeCommand.mock.calls[0].arguments, [
    'setValue',
    'mobile:terminateApp',
    'element',
  ]);
  assert.deepEqual(driver.events, ['clearTimeout', 'proxy', 'startTimeout']);
});

for (const context of ['FLUTTER', 'NATIVE_APP']) {
  it(`normalizes clipboard execute names before forwarding in ${context}`, async () => {
    const driver = fakeDriver();
    driver.currentContext = context;
    for (const space of ['', ' ', '   ']) {
      for (const method of ['setClipboard', 'getClipboard']) {
        const params = method === 'setClipboard' ? [{content: 'YQ=='}] : [];
        await FlutterDriver.prototype.executeCommand.call(driver, 'execute', `mobile:${space}${method}`, params);
        assert.deepEqual(driver.proxydriver.executeCommand.mock.calls.at(-1)?.arguments, [
          'execute',
          `mobile: ${method}`,
          params,
        ]);
      }
    }
  });

  it(`validates mobile clipboard writes and forwards native options in ${context}`, async () => {
    const driver = fakeDriver();
    driver.currentContext = context;
    await assert.rejects(
      FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile:   setClipboard', [
        {content: '/w==', contentType: 'plaintext'},
      ]),
      errors.InvalidArgumentError,
    );
    assert.equal(driver.proxydriver.executeCommand.mock.callCount(), 0);
    for (const params of [
      {content: 'YQ', label: 'Android'},
      {content: '/w==', contentType: 'image', mode: 'xpc'},
    ]) {
      await FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: setClipboard', [params]);
    }
    assert.deepEqual(
      driver.proxydriver.executeCommand.mock.calls.map((call) => (call.arguments as unknown[])[2]),
      [[{content: 'YQ==', label: 'Android'}], [{content: '/w==', contentType: 'image', mode: 'xpc'}]],
    );
    const reader = {...driver, proxydriver: {executeCommand: async () => 'YQ=='}};
    assert.equal(
      await FlutterDriver.prototype.executeCommand.call(reader, 'execute', 'mobile: getClipboard', []),
      'YQ==',
    );
  });
}

it('converts iOS XPC text and URLs at the native clipboard boundary', async () => {
  for (const [contentType, text] of [
    [undefined, '日本語'],
    ['plaintext', ''],
    ['url', 'https://example.com/'],
  ] as const) {
    const driver = fakeDriver();
    const options = {mode: 'xpc', contentType};
    const content = Buffer.from(text).toString('base64');
    await FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: setClipboard', [
      {...options, content},
    ]);
    assert.deepEqual(driver.proxydriver.executeCommand.mock.calls[0].arguments, [
      'execute',
      'mobile: setClipboard',
      [{...options, content: text}],
    ]);
    const reader = {...driver, proxydriver: {executeCommand: async () => text}};
    assert.equal(
      await FlutterDriver.prototype.executeCommand.call(reader, 'execute', 'mobile: getClipboard', [options]),
      content,
    );
  }
});

it('normalizes base64 for the proxied native clipboard endpoint', async () => {
  const driver = fakeDriver();
  driver.currentContext = 'NATIVE_APP';
  await FlutterDriver.prototype.executeCommand.call(driver, 'setClipboard', 'Y Q', 'plaintext', 'label');
  assert.deepEqual(driver.proxydriver.executeCommand.mock.calls[0].arguments, [
    'setClipboard',
    'YQ==',
    'plaintext',
    'label',
  ]);
});
