import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {
  AppProcessMismatchError,
  DriverExtensionNotFoundError,
  FlutterConnectTimeoutError,
  VmConnectionClosedError,
} from '../../lib/errors.js';
import {FlutterSession, type FlutterSessionOptions} from '../../lib/session.js';
import {FakeBridge} from './fake-bridge.js';
import {FakeVm} from './fake-vm.js';

const silent = {debug() {}, info() {}, warn() {}};

describe('FlutterSession', () => {
  let vm: FakeVm;
  let bridge: FakeBridge;
  let session: FlutterSession;

  const open = (options: Partial<FlutterSessionOptions> = {}) =>
    (session = new FlutterSession({
      bridge,
      log: silent,
      connectTimeout: 1000,
      retryInterval: 20,
      devicePort: 8283,
      ...options,
    }));

  beforeEach(async () => {
    vm = await new FakeVm({pid: 77, isolates: ['isolates/1']}).start();
    bridge = new FakeBridge(vm);
  });
  afterEach(async () => {
    await session?.close();
    await vm.stop();
  });

  it('forwards the device port, connects and selects the isolate', async () => {
    open();
    assert.equal(session.isConnected, false);
    await session.ensureConnected('io.example.app');
    assert.deepEqual(bridge.forwards, [8283]);
    assert.equal(session.isConnected, true);
    assert.equal(session.currentIsolateId, 'isolates/1');
    assert.equal(session.vmServiceUrl, vm.url);
  });

  it('reads the VM once per connection attempt, also when it reconnects', async () => {
    open();
    await session.ensureConnected('io.example.app');
    assert.deepEqual(
      vm.requests.map((r) => r.method),
      ['getVM', 'getIsolate'],
    );
    vm.drop();
    await new Promise((resolve) => setTimeout(resolve, 50));
    vm.requests.length = 0;
    await session.ensureConnected('io.example.app');
    assert.deepEqual(
      vm.requests.map((r) => r.method),
      ['getVM', 'getIsolate'],
    );
  });

  it('shares one attempt between concurrent callers', async () => {
    open();
    await Promise.all([1, 2, 3].map(() => session.ensureConnected('io.example.app')));
    assert.equal(bridge.pidQueries.length, 1, 'one connection attempt');
    assert.deepEqual(bridge.forwards, [8283]);
  });

  it('connects to a VM service URL without forwarding', async () => {
    open({devicePort: undefined, vmServiceUrl: vm.url});
    await session.ensureConnected('io.example.app');
    assert.deepEqual(bridge.forwards, []);
    assert.equal(session.vmServiceUrl, vm.url);
  });

  it('sends driver commands through the selected isolate', async () => {
    vm.onDriver('get_health', () => ({isError: false, response: {status: 'ok'}}));
    open();
    assert.deepEqual(await session.send({command: 'get_health'}, 'io.example.app'), {status: 'ok'});
    assert.equal(vm.received('ext.flutter.driver')[0].params.isolateId, 'isolates/1');
  });

  it('retries until the engine listens', async () => {
    vm.refusing = true;
    open({connectTimeout: 3000});
    const connected = session.ensureConnected('io.example.app');
    await new Promise((resolve) => setTimeout(resolve, 150));
    vm.refusing = false;
    await connected;
    assert.equal(session.isConnected, true);
  });

  it('gives up at the deadline with the last reason', async () => {
    await vm.stop();
    open({connectTimeout: 200});
    const started = Date.now();
    await assert.rejects(
      session.ensureConnected('io.example.app'),
      (err: Error) => err instanceof FlutterConnectTimeoutError && /within 200 ms: .*ECONNREFUSED/.test(err.message),
    );
    assert.ok(Date.now() - started < 1500);
  });

  describe('deadline', () => {
    it('covers all steps together, not each one', async () => {
      vm.delay = 150; // connect, getVM, getIsolate: 300 ms of replies against a 200 ms deadline
      open({connectTimeout: 200});
      const started = Date.now();
      await assert.rejects(session.ensureConnected('io.example.app'), FlutterConnectTimeoutError);
      assert.ok(Date.now() - started < 400, `took ${Date.now() - started} ms`);
    });

    it('covers a device call that never answers', async () => {
      bridge.forwardDelay = Infinity;
      open({connectTimeout: 200});
      const started = Date.now();
      await assert.rejects(session.ensureConnected('io.example.app'), /forward/);
      assert.ok(Date.now() - started < 400, `took ${Date.now() - started} ms`);
    });
  });

  describe('identity check', () => {
    it('accepts any process of the app', async () => {
      bridge.pids = [5, 77];
      open();
      await session.ensureConnected('io.example.app');
      assert.deepEqual(bridge.pidQueries, ['io.example.app']);
    });

    it('rejects a VM service of another process when it stays that way', async () => {
      bridge.pids = [5];
      open({connectTimeout: 200});
      await assert.rejects(
        session.ensureConnected('io.example.app'),
        (err: Error) => err instanceof AppProcessMismatchError && /77.*io\.example\.app.*5/.test(err.message),
      );
      assert.equal(session.isConnected, false);
    });

    it('waits for the app to take over the port', async () => {
      bridge.pids = [5];
      open({connectTimeout: 2000});
      const connected = session.ensureConnected('io.example.app');
      setTimeout(() => (bridge.pids = [77]), 100);
      await connected;
      assert.equal(session.isConnected, true);
    });

    it('is skipped without an app id', async () => {
      bridge.pids = [5];
      open();
      await session.ensureConnected();
      assert.deepEqual(bridge.pidQueries, []);
    });
  });

  it('connects without the process check when the device cannot list processes, and says so', async () => {
    bridge.canListProcesses = false;
    const warnings: string[] = [];
    open({log: {...silent, warn: (message: string) => void warnings.push(message)}});
    await session.ensureConnected('io.example.app');
    assert.equal(session.isConnected, true);
    assert.match(warnings[0], /cannot list processes/);
  });

  it('warns about the missing process check once per session, not at every connection', async () => {
    bridge.canListProcesses = false;
    const warnings: string[] = [];
    open({log: {...silent, warn: (message: string) => void warnings.push(message)}});
    await session.ensureConnected('io.example.app');
    await session.reconnect();
    assert.equal(warnings.length, 1);
  });

  it('names what to do about the missing process check, when the bridge knows', async () => {
    bridge.canListProcesses = false;
    bridge.processCheckHint = 'start a tunnel';
    const warnings: string[] = [];
    open({log: {...silent, warn: (message: string) => void warnings.push(message)}});
    await session.ensureConnected('io.example.app');
    assert.match(warnings[0], /not checked to belong to the app: start a tunnel/);
  });

  it('waits between attempts instead of spinning when the interval exceeds the deadline', async () => {
    bridge.pids = [5];
    open({connectTimeout: 200, retryInterval: 5000});
    await assert.rejects(session.ensureConnected('io.example.app'), AppProcessMismatchError);
    assert.ok(bridge.pidQueries.length <= 3, `${bridge.pidQueries.length} attempts`);
  });

  describe('isolates', () => {
    it('fails when no isolate serves the driver extension', async () => {
      await vm.stop();
      vm = await new FakeVm({pid: 77, noDriver: ['isolates/1']}).start();
      bridge = new FakeBridge(vm);
      open({connectTimeout: 200});
      await assert.rejects(session.ensureConnected('io.example.app'), DriverExtensionNotFoundError);
    });

    it('waits for a late driver isolate', async () => {
      let ready = false;
      vm.on('getIsolate', (params) => ({
        type: 'Isolate',
        id: params.isolateId,
        extensionRPCs: ready ? ['ext.flutter.driver'] : [],
      }));
      open({connectTimeout: 2000});
      const connected = session.ensureConnected('io.example.app');
      setTimeout(() => (ready = true), 100);
      await connected;
      assert.equal(session.currentIsolateId, 'isolates/1');
    });

    it('uses the required isolate', async () => {
      await vm.stop();
      vm = await new FakeVm({pid: 77, isolates: ['isolates/1', 'isolates/2']}).start();
      bridge = new FakeBridge(vm);
      open({isolateId: '2'});
      await session.ensureConnected('io.example.app');
      assert.equal(session.currentIsolateId, 'isolates/2');
    });
  });

  describe('reconnecting', () => {
    it('reconnects on the next use after the connection dropped', async () => {
      open();
      await session.ensureConnected('io.example.app');
      vm.drop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(session.isConnected, false);
      await session.ensureConnected('io.example.app');
      assert.equal(session.isConnected, true);
      assert.deepEqual(bridge.forwards, [8283, 8283], 'the forward is issued again, which restores a lost one');
    });

    it('keeps the isolate chosen by the user over the required one', async () => {
      await vm.stop();
      vm = await new FakeVm({pid: 77, isolates: ['isolates/1', 'isolates/2']}).start();
      bridge = new FakeBridge(vm);
      open({isolateId: '2'});
      await session.ensureConnected('io.example.app');
      session.useIsolate('isolates/1');
      vm.drop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await session.ensureConnected('io.example.app');
      assert.equal(session.currentIsolateId, 'isolates/1');
    });

    it('checks the app again when asked to reconnect without naming it', async () => {
      open();
      await session.ensureConnected('io.example.app');
      await session.reconnect();
      assert.deepEqual(bridge.pidQueries, ['io.example.app', 'io.example.app']);
      bridge.pids = [999];
      await assert.rejects(session.reconnect(), AppProcessMismatchError);
    });

    it('follows an app restart: new process, new isolate', async () => {
      open();
      await session.ensureConnected('io.example.app');
      vm.restart(88, ['isolates/9']);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await session.ensureConnected('io.example.app');
      assert.equal(session.currentIsolateId, 'isolates/9');
      assert.equal(bridge.pidQueries.length, 2, 'one attempt per connection');
    });

    it('fails a command whose connection drops, and the next one reconnects', async () => {
      vm.onDriver('tap', () => new Promise(() => {}));
      open();
      const pending = session.send({command: 'tap'}, 'io.example.app');
      await new Promise((resolve) => setTimeout(resolve, 50));
      vm.drop();
      await assert.rejects(pending, VmConnectionClosedError);
      vm.onDriver('tap', () => ({isError: false, response: {}}));
      await session.send({command: 'tap'}, 'io.example.app');
    });
  });

  describe('close', () => {
    it('ends a connection attempt in flight without leaking the connection or the forward', async () => {
      vm.delay = 200;
      open({connectTimeout: 2000});
      const connecting = session.ensureConnected('io.example.app');
      const outcome = assert.rejects(connecting, /closed/);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await session.close();
      await outcome;
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(vm.connectionCount, 0);
      assert.equal(bridge.releases, 1);
      assert.equal(session.isConnected, false);
    });

    it('ends a retrying attempt', async () => {
      await vm.stop();
      open({connectTimeout: 5000, retryInterval: 50});
      const connecting = session.ensureConnected('io.example.app');
      const outcome = assert.rejects(connecting, /closed/);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const started = Date.now();
      await session.close();
      await outcome;
      assert.ok(Date.now() - started < 2000);
    });

    it('closes the connection, releases the device and refuses further use', async () => {
      open();
      await session.ensureConnected('io.example.app');
      await session.close();
      assert.equal(session.isConnected, false);
      assert.equal(bridge.releases, 1);
      await assert.rejects(session.ensureConnected('io.example.app'), /closed/);
    });

    it('works before the first connection', async () => {
      open();
      await session.close();
      assert.equal(bridge.releases, 1);
    });
  });
});
