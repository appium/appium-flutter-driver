import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import net from 'node:net';
import {it, mock} from 'node:test';

import {errors} from 'appium/driver.js';

import {FlutterDriver} from '../lib/driver.js';
import {AndroidSession} from '../lib/platforms/android.js';
import {deviceTools} from '../lib/platforms/ios-device.js';
import {IosSession} from '../lib/platforms/ios.js';
import type {MobileVmTransport} from '../lib/platforms/mobile-vm-transport.js';
import type {PlatformSession} from '../lib/platforms/platform.js';
import {reConnectFlutterDriver} from '../lib/sessions/session.js';
import type {LogMonitor} from '../lib/vm/log-monitor.js';
import {startVmServiceLogMonitor} from '../lib/vm/observatory.js';
import {asHost, FakeVmService, noopLog, tcpPort, withForward} from './server.js';

// Records the order of proxy calls and newCommandTimeout changes.
function fakeDriver(platform: 'iOS' | 'Android' = 'iOS') {
  const events: string[] = [];
  const internalCaps: Partial<FlutterDriver['_internalCaps']> = {platformName: platform};
  const native = {
    opts: {} as {udid?: string},
    executeCommand: mock.fn(async (): Promise<unknown> => {
      events.push('proxy');
      return undefined;
    }),
    activateApp: mock.fn(async () => events.push('activateApp')),
    isRealDevice: () => false,
  };
  const driver = new FlutterDriver({}, false);
  const session = new (platform === 'iOS' ? IosSession : AndroidSession)(native as never, internalCaps, driver.log);
  const state = {
    events,
    sessionId: 'test-session',
    _currentContext: 'FLUTTER',
    _connectedVmServiceUrl: null as string | null,
    _platformSession: session as PlatformSession,
    _proxydriver: native,
    clearNewCommandTimeout: async () => events.push('clearTimeout'),
    startNewCommandTimeout: async () => events.push('startTimeout'),
  };
  // BaseDriver.executeCommand relies on the state its constructor sets up (commands queue,
  // event emitter, pending command controllers), so the fake is a real driver with the
  // session state, the native driver and the newCommandTimeout hooks replaced.
  const fake = Object.assign(driver as unknown as typeof state, state);
  // The platform session keeps the capabilities and the log monitor, which the tests swap
  Object.defineProperties(fake, {
    _internalCaps: {
      get: () => (session as unknown as {caps: unknown}).caps,
      set: (caps) => {
        (session as unknown as {caps: unknown}).caps = caps;
      },
    },
    _logmon: {
      get: () => session.logMonitor,
      set: (monitor) => {
        session.logMonitor = monitor;
      },
    },
    _localServer: {get: () => (session as unknown as {localServer: net.Server | null}).localServer},
  });
  return fake as typeof state & {
    _transport: MobileVmTransport;
    _internalCaps: Record<string, any>;
    _logmon: LogMonitor | null;
    _localServer: net.Server | null;
  };
}

function createLogMonitor(emitter = new EventEmitter()) {
  return {emitter, logmon: startVmServiceLogMonitor(emitter)};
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

  assert.deepEqual(driver._proxydriver.executeCommand.mock.calls[0].arguments, [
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

  assert.equal(driver._proxydriver.executeCommand.mock.callCount(), 1);
});

it('reconnects after mobile: startActivity and skips it when skipAttachObservatoryUrl is set', async () => {
  const driver = fakeDriver('Android');
  const params = {intent: 'com.example.app/.MainActivity'};

  await assert.rejects(
    FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: startActivity', [params]),
    /mandatory logcat service/,
  );
  assert.deepEqual(driver._proxydriver.executeCommand.mock.calls[0].arguments, [
    'execute',
    'mobile: startActivity',
    [params],
  ]);

  driver._proxydriver.executeCommand.mock.mockImplementation(async () => 'Starting: Intent');
  const output = await FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: startActivity', [
    {...params, skipAttachObservatoryUrl: true},
  ]);
  assert.equal(output, 'Starting: Intent');
  assert.equal(driver._proxydriver.executeCommand.mock.callCount(), 2);
});

// An Android session whose UiAutomator2 forwards the VM service port through adb
function androidDriver() {
  const driver = fakeDriver('Android');
  const forwarded: unknown[][] = [];
  driver._internalCaps = {platformName: 'Android', maxRetryCount: 1, retryBackoffTime: 1};
  Object.assign(driver._proxydriver, {
    adb: withForward({forwardPort: async (...args: unknown[]) => forwarded.push(args)}),
  });
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  const announce = (port: number) =>
    emitter.emit('output', {
      timestamp: Date.now(),
      level: 'I',
      message: `flutter: The Dart VM service is listening on http://127.0.0.1:${port}/`,
    });
  return {driver, forwarded, announce};
}

async function startVmService() {
  const server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}));
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));
  return server;
}

it('reuses the URL of the running Android app after mobile: startActivity announces nothing new', async () => {
  const server = await startVmService();
  const port = tcpPort(server.wss);
  const {driver, forwarded, announce} = androidDriver();
  announce(port);
  driver._proxydriver.executeCommand.mock.mockImplementation(async () => 'Starting: Intent');

  try {
    const output = await FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: startActivity', [
      {intent: 'com.example.app/.MainActivity'},
    ]);
    assert.equal(output, 'Starting: Intent');
    assert.deepEqual(forwarded, [[`${port}`, `${port}`]]);
    assert.equal(driver._connectedVmServiceUrl, `ws://127.0.0.1:${port}/ws`);
    assert.equal(driver._transport.socket?.isolateId, 'isolates/1');
  } finally {
    driver._transport.socket?.close();
    await server.close();
  }
});

it('connects to the new URL when mobile: startActivity restarts the Android app', async () => {
  const server = await startVmService();
  const port = tcpPort(server.wss);
  const {driver, forwarded, announce} = androidDriver();
  announce(1);
  driver._proxydriver.executeCommand = mock.fn(async () => {
    announce(port);
    return 'Starting: Intent';
  });

  try {
    const output = await FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: startActivity', [
      {intent: 'com.example.app/.MainActivity'},
    ]);
    assert.equal(output, 'Starting: Intent');
    assert.deepEqual(forwarded, [[`${port}`, `${port}`]]);
    assert.equal(driver._connectedVmServiceUrl, `ws://127.0.0.1:${port}/ws`);
    assert.equal(driver._transport.socket?.isolateId, 'isolates/1');
  } finally {
    driver._transport.socket?.close();
    await server.close();
  }
});

// The reconnect can wait for the Dart VM Service URL far longer than newCommandTimeout, so the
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

it('pauses newCommandTimeout during activateApp and reuses the active Dart VM Service URL when resuming from background', async () => {
  const server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  const port = tcpPort(server.wss);
  server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}));
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));

  const driver = fakeDriver();
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: `flutter: The Dart VM service is listening on http://127.0.0.1:${port}/`,
  });

  try {
    await FlutterDriver.prototype.executeCommand.call(driver, 'activateApp', 'com.example.app');
    assert.equal(driver._connectedVmServiceUrl, `ws://127.0.0.1:${port}/ws`);
    assert.equal(driver._transport.socket?.isolateId, 'isolates/1');
    assert.equal(driver.events[0], 'clearTimeout');
    assert.deepEqual(driver.events.slice(driver.events.indexOf('activateApp')), ['activateApp', 'startTimeout']);
  } finally {
    driver._transport.socket?.close();
    await server.close();
  }
});

it('falls back to waiting for a new observatory log when the previous URL is dead on activateApp', async () => {
  const driver = fakeDriver();
  driver._internalCaps = {platformName: 'iOS', maxRetryCount: 2, retryBackoffTime: 10};
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: 'flutter: The Dart VM service is listening on http://127.0.0.1:1/dead=/',
  });

  setTimeout(() => {
    emitter.emit('output', {
      timestamp: Date.now(),
      level: 'I',
      message: 'flutter: The Dart VM service is listening on http://127.0.0.1:2/fresh=/',
    });
  }, 5);

  await assert.rejects(
    FlutterDriver.prototype.activateApp.call(driver, 'com.example.app'),
    /Cannot connect to the Dart VM Service URL at 127\.0\.0\.1:2\./,
  );

  assert.equal(driver._connectedVmServiceUrl, null);
});

it('captures a new Dart VM Service URL emitted while mobile: launchApp is executing', async () => {
  const driver = fakeDriver();
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: 'flutter: The Dart VM service is listening on http://127.0.0.1:1/old=/',
  });

  driver._proxydriver.executeCommand = mock.fn(async () => {
    driver.events.push('proxy');
    emitter.emit('output', {
      timestamp: Date.now(),
      level: 'I',
      message: 'flutter: The Dart VM service is listening on http://127.0.0.1:2/new=/',
    });
  });

  await assert.rejects(
    FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: launchApp', [
      {bundleId: 'com.example.app'},
    ]),
    /Cannot connect to the Dart VM Service URL at 127\.0\.0\.1:2\./,
  );

  assert.equal(driver._connectedVmServiceUrl, null);
});

it('closes existing socket and forwarding connections before restarting localServer on real iOS device activateApp', async () => {
  const server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  const remotePort = tcpPort(server.wss);
  server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}));
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));

  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const forwardingPort = tcpPort(probe);
  await new Promise((resolve) => probe.close(resolve));

  const connectPortMock = mock.method(deviceTools, 'connectPort', async (_udid: string, targetPort: number) => {
    const sock = net.connect(Number(targetPort), '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      sock.once('connect', resolve);
      sock.once('error', reject);
    });
    return sock;
  });

  const driver = fakeDriver();
  driver._internalCaps = {platformName: 'iOS', forwardingPort};
  driver._proxydriver.isRealDevice = () => true;
  driver._proxydriver.opts = {udid: 'real-device-udid'};

  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: `flutter: The Dart VM service is listening on http://127.0.0.1:${remotePort}/`,
  });

  const beforeExitListeners = process.listenerCount('beforeExit');
  try {
    // Initial connection sets up driver._localServer and a live WebSocket through it
    await FlutterDriver.prototype.activateApp.call(driver, 'com.example.app');
    const firstServer = driver._localServer;
    const firstSocket = driver._transport.socket;
    assert.ok(firstServer);
    assert.ok(firstSocket);
    assert.equal(driver._connectedVmServiceUrl, `ws://127.0.0.1:${forwardingPort}/ws`);

    // Second activateApp with no new log line while the first connection is still alive
    await FlutterDriver.prototype.activateApp.call(driver, 'com.example.app');
    assert.ok(driver._localServer);
    assert.notEqual(driver._localServer, firstServer);
    assert.ok(driver._transport.socket);
    assert.notEqual(driver._transport.socket, firstSocket);
    assert.equal(driver._connectedVmServiceUrl, `ws://127.0.0.1:${forwardingPort}/ws`);
    assert.ok(connectPortMock.mock.callCount() >= 2);
  } finally {
    connectPortMock.mock.restore();
    driver._transport.socket?.close();
    driver._localServer?.close();
    await server.close();
  }
  assert.equal(process.listenerCount('beforeExit'), beforeExitListeners);
});

it('forwards the announced port to the same local port when forwardingPort is not set on a real iOS device', async () => {
  const server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}));
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));

  // The app announces a port that nothing listens on yet: the driver listens on it and forwards it to the device
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const announcedPort = tcpPort(probe);
  await new Promise((resolve) => probe.close(resolve));

  const connectPortMock = mock.method(deviceTools, 'connectPort', async () => {
    const sock = net.connect(tcpPort(server.wss), '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      sock.once('connect', resolve);
      sock.once('error', reject);
    });
    return sock;
  });

  const driver = fakeDriver();
  driver._internalCaps = {platformName: 'iOS'};
  driver._proxydriver.isRealDevice = () => true;
  driver._proxydriver.opts = {udid: 'real-device-udid'};
  const {emitter, logmon} = createLogMonitor();
  driver._logmon = logmon;
  emitter.emit('output', {
    timestamp: Date.now(),
    level: 'I',
    message: `flutter: The Dart VM service is listening on http://127.0.0.1:${announcedPort}/`,
  });

  try {
    await FlutterDriver.prototype.activateApp.call(driver, 'com.example.app');
    assert.equal(driver._connectedVmServiceUrl, `ws://127.0.0.1:${announcedPort}/ws`);
    assert.ok(driver._transport.socket);
    assert.equal(connectPortMock.mock.calls[0].arguments[1], announcedPort);
  } finally {
    connectPortMock.mock.restore();
    driver._transport.socket?.close();
    driver._localServer?.close();
    await server.close();
  }
});

it('normalizes mobile extension names for lifecycle and other native commands', async () => {
  const driver = fakeDriver();
  driver._currentContext = 'NATIVE_APP';
  for (const method of ['activateApp', 'launchApp', 'terminateApp', 'deviceInfo']) {
    const params = [{skipAttachObservatoryUrl: true}];
    for (const space of ['', ' ', '   ']) {
      await FlutterDriver.prototype.executeCommand.call(driver, 'execute', `mobile:${space}${method}`, params);
      assert.deepEqual(driver._proxydriver.executeCommand.mock.calls.at(-1)?.arguments, [
        'execute',
        `mobile: ${method}`,
        params,
      ]);
    }
  }
});

it('leaves mobile-prefixed text in regular command arguments untouched', async () => {
  const driver = fakeDriver();
  driver._currentContext = 'NATIVE_APP';
  await FlutterDriver.prototype.executeCommand.call(driver, 'setValue', 'mobile:terminateApp', 'element');
  assert.deepEqual(driver._proxydriver.executeCommand.mock.calls[0].arguments, [
    'setValue',
    'mobile:terminateApp',
    'element',
  ]);
  assert.deepEqual(driver.events, ['clearTimeout', 'proxy', 'startTimeout']);
});

for (const context of ['FLUTTER', 'NATIVE_APP']) {
  it(`normalizes clipboard execute names before forwarding in ${context}`, async () => {
    const driver = fakeDriver();
    driver._currentContext = context;
    for (const space of ['', ' ', '   ']) {
      for (const method of ['setClipboard', 'getClipboard']) {
        const params = method === 'setClipboard' ? [{content: 'YQ=='}] : [];
        await FlutterDriver.prototype.executeCommand.call(driver, 'execute', `mobile:${space}${method}`, params);
        assert.deepEqual(driver._proxydriver.executeCommand.mock.calls.at(-1)?.arguments, [
          'execute',
          `mobile: ${method}`,
          params,
        ]);
      }
    }
  });

  it(`validates mobile clipboard writes and forwards native options in ${context}`, async () => {
    const driver = fakeDriver();
    driver._currentContext = context;
    await assert.rejects(
      FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile:   setClipboard', [
        {content: '/w==', contentType: 'plaintext'},
      ]),
      errors.InvalidArgumentError,
    );
    assert.equal(driver._proxydriver.executeCommand.mock.callCount(), 0);
    for (const params of [
      {content: 'YQ', label: 'Android'},
      {content: '/w==', contentType: 'image', mode: 'xpc'},
    ]) {
      await FlutterDriver.prototype.executeCommand.call(driver, 'execute', 'mobile: setClipboard', [params]);
    }
    assert.deepEqual(
      driver._proxydriver.executeCommand.mock.calls.map((call) => (call.arguments as unknown[])[2]),
      [[{content: 'YQ==', label: 'Android'}], [{content: '/w==', contentType: 'image', mode: 'xpc'}]],
    );
    const reader = {...driver, log: noopLog, _proxydriver: {executeCommand: async () => 'YQ=='}};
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
    assert.deepEqual(driver._proxydriver.executeCommand.mock.calls[0].arguments, [
      'execute',
      'mobile: setClipboard',
      [{...options, content: text}],
    ]);
    const reader = {...driver, log: noopLog, _proxydriver: {executeCommand: async () => text}};
    assert.equal(
      await FlutterDriver.prototype.executeCommand.call(reader, 'execute', 'mobile: getClipboard', [options]),
      content,
    );
  }
});

it('normalizes base64 for the proxied native clipboard endpoint', async () => {
  const driver = fakeDriver();
  driver._currentContext = 'NATIVE_APP';
  await FlutterDriver.prototype.executeCommand.call(driver, 'setClipboard', 'Y Q', 'plaintext', 'label');
  assert.deepEqual(driver._proxydriver.executeCommand.mock.calls[0].arguments, [
    'setClipboard',
    'YQ==',
    'plaintext',
    'label',
  ]);
});

for (const platform of ['Android', 'iOS'] as const) {
  it(`${platform}: a reconnect that finishes after the session was stopped leaves no connection`, async () => {
    const server = await startVmService();
    const port = tcpPort(server.wss);
    const release = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    server.register('getVM', async () => {
      requested.resolve();
      await release.promise;
      return {isolates: [{name: 'main', id: 'isolates/1'}]};
    });
    const driver = fakeDriver(platform);
    const session = driver._platformSession;
    driver._internalCaps = {
      platformName: platform,
      observatoryWsUri: `ws://127.0.0.1:${port}/ws`,
      skipPortForward: true,
    };

    try {
      const reconnect = reConnectFlutterDriver.call(asHost(driver), driver._internalCaps, false);
      const outcome = reconnect.then(
        () => null,
        (e: Error) => e,
      );
      await requested.promise;
      // What deleteSession does
      await session.stop();
      driver._platformSession = null as never;
      driver._connectedVmServiceUrl = null;
      release.resolve();

      assert.match(String(await outcome), /stopped while connecting/);
      assert.equal((session as unknown as {transport: MobileVmTransport}).transport.socket, null);
      assert.equal(driver._connectedVmServiceUrl, null);
    } finally {
      release.resolve();
      await server.close();
    }
  });
}

it('publishes a successful URL even during socket recovery and clears it on explicit failure', async () => {
  const driver = fakeDriver('Android');
  const url = 'ws://localhost:9876/ws';
  const socket = {isConnected: false};
  Object.assign(driver._platformSession, {vmServiceUrl: url, connect: async () => {}});
  Object.assign(driver._transport, {socket});
  const host = asHost(driver);
  await reConnectFlutterDriver.call(host, driver._internalCaps);
  assert.equal(await FlutterDriver.prototype.execute.call(host, 'flutter:getVMServiceUrl', []), url);
  socket.isConnected = true;
  assert.equal(await FlutterDriver.prototype.execute.call(host, 'flutter:getVMServiceUrl', []), url);
  driver._platformSession.connect = async () => {
    // Mobile sessions detach the old socket before attempting the replacement.
    driver._transport.detach();
    throw new Error('attach failed');
  };
  await assert.rejects(reConnectFlutterDriver.call(host, driver._internalCaps), /attach failed/);
  assert.equal(await FlutterDriver.prototype.execute.call(host, 'flutter:getVMServiceUrl', []), null);
});
