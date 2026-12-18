import assert from 'node:assert/strict';
import {it, mock} from 'node:test';

import {FlutterDriver} from '../lib/driver.js';
import {AndroidVmForwarder} from '../lib/platforms/android-vm-forwarder.js';
import {AndroidSession} from '../lib/platforms/android.js';
import {FakeVmService, noopLog, tcpPort} from './server.js';

const bindError = new Error('adb: error: cannot bind listener: Address already in use');

function mockAdb(firstError?: Error, allocated = '51234\n') {
  return {
    adbExec: mock.fn(async (args: string[]) => {
      if (args[2] === 'tcp:0') {
        return allocated;
      }
      if (firstError) {
        throw firstError;
      }
      return '';
    }),
    curDeviceId: 'device',
    getForwardList: async () => ['device tcp:51234 tcp:43210'],
    removePortForward: mock.fn(async (_port: string) => {}),
  };
}

function fixture(firstError?: Error, allocated?: string) {
  const driver = new FlutterDriver({}, false);
  const adb = mockAdb(firstError, allocated);
  const proxy = {adb};
  const caps = {platformName: 'Android', observatoryWsUri: 'http://127.0.0.1:43210/token=/ws', skipPortForward: false};
  driver._internalCaps = {...driver.caps, ...caps};
  const session = new AndroidSession(proxy as never, caps, driver.log);
  driver._platformSession = session;
  const connect = (overrides = {}) => {
    Object.assign(caps, overrides);
    return session.resolveVmServiceUrl();
  };
  return {driver, adb, connect, caps};
}

it('keeps the VM port when available without replacing another ADB forward', async () => {
  const {adb, connect} = fixture();
  assert.equal(await connect(), 'ws://127.0.0.1:43210/token=/ws');
  assert.deepEqual(adb.adbExec.mock.calls[0].arguments[0], ['forward', '--no-rebind', 'tcp:43210', 'tcp:43210']);
});

for (const conflict of [bindError, new Error('adb: error: cannot rebind existing socket')]) {
  it(`asks ADB for a free host port on "${conflict.message}" and removes only that forward`, async () => {
    const {driver, adb, connect} = fixture(conflict);
    assert.equal(await connect(), 'ws://127.0.0.1:51234/token=/ws');
    assert.deepEqual(
      adb.adbExec.mock.calls.map((call) => call.arguments[0]),
      [
        ['forward', '--no-rebind', 'tcp:43210', 'tcp:43210'],
        ['forward', '--no-rebind', 'tcp:0', 'tcp:43210'],
      ],
    );
    await driver.deleteSession();
    assert.deepEqual(
      adb.removePortForward.mock.calls.map((call) => call.arguments),
      [['51234']],
    );
  });
}

it('propagates a conflict on an explicit forwardingPort without removing the listener', async () => {
  const {driver, adb, connect} = fixture(bindError);
  await assert.rejects(connect({forwardingPort: 49876}), (err) => err === bindError);
  assert.equal(adb.adbExec.mock.callCount(), 1);
  assert.equal(adb.adbExec.mock.calls[0].arguments[0][2], 'tcp:49876');
  await driver.deleteSession();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('does not retry unrelated ADB failures', async () => {
  const offline = new Error('adb: device offline');
  const {driver, adb, connect} = fixture(offline);
  await assert.rejects(connect(), (err) => err === offline);
  assert.equal(adb.adbExec.mock.callCount(), 1);
  await driver.deleteSession();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('does not record an invalid port returned by ADB', async () => {
  const {driver, adb, connect} = fixture(bindError, 'not a port');
  await assert.rejects(connect(), /invalid port/i);
  await driver.deleteSession();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('leaves a supplied URI alone when forwarding is skipped', async () => {
  const {adb, connect} = fixture();
  assert.equal(await connect({skipPortForward: true}), 'ws://127.0.0.1:43210/token=/ws');
  assert.equal(adb.adbExec.mock.callCount(), 0);
});

it('reuses the allocated port when reconnecting to the same VM', async () => {
  const {connect, adb} = fixture(bindError);
  const url = await connect();
  assert.equal(await connect(), url);
  assert.equal(adb.adbExec.mock.callCount(), 2);
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('does not delete a forward that another device has taken over', async () => {
  const {driver, connect, adb} = fixture(bindError);
  await connect();
  adb.getForwardList = async () => ['other tcp:51234 tcp:43210', 'device tcp:51234 tcp:12345'];
  await driver.deleteSession();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('releases the previous forward when a relaunched app announces a new VM port', async () => {
  const {connect, adb} = fixture();
  adb.getForwardList = async () => ['device tcp:43210 tcp:43210'];
  await connect();
  assert.equal(await connect({observatoryWsUri: 'ws://127.0.0.1:45678/ws'}), 'ws://127.0.0.1:45678/ws');
  assert.deepEqual(adb.removePortForward.mock.calls[0].arguments, ['43210']);
});

it('uses the allocated port directly when forwardingPort is zero', async () => {
  const {connect, adb} = fixture();
  assert.equal(await connect({forwardingPort: 0}), 'ws://127.0.0.1:51234/token=/ws');
  assert.equal(adb.adbExec.mock.callCount(), 1);
  assert.equal(adb.adbExec.mock.calls[0].arguments[0][2], 'tcp:0');
});

it('clears flutter:getVMServiceUrl when the replacement forward fails', async () => {
  const server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}));
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));
  const port = tcpPort(server.wss);
  const {driver, adb, caps} = fixture();
  try {
    caps.observatoryWsUri = `ws://127.0.0.1:${port}/ws`;
    await driver.execute('flutter:connectObservatoryWsUrl', []);
    assert.equal(await driver.execute('flutter:getVMServiceUrl', []), caps.observatoryWsUri);

    adb.getForwardList = async () => [`device tcp:${port} tcp:${port}`];
    const error = new Error('device offline');
    adb.adbExec.mock.mockImplementation(async () => {
      throw error;
    });
    caps.observatoryWsUri = 'ws://127.0.0.1:1234/ws';
    await assert.rejects(driver.execute('flutter:connectObservatoryWsUrl', []), (err) => err === error);
    assert.deepEqual(adb.removePortForward.mock.calls[0].arguments, [String(port)]);
    assert.equal(await driver.execute('flutter:getVMServiceUrl', []), null);
  } finally {
    await driver.deleteSession();
    await server.close();
  }
  assert.equal(adb.removePortForward.mock.callCount(), 1);
});

for (const options of [{}, {forwardingPort: 43210}]) {
  it(`borrows a matching ${'forwardingPort' in options ? 'explicit' : 'default'} forward without deleting it`, async () => {
    const {driver, adb, connect} = fixture(new Error('cannot rebind existing socket'));
    adb.getForwardList = async () => ['device tcp:43210 tcp:43210'];
    assert.equal(await connect(options), 'ws://127.0.0.1:43210/token=/ws');
    assert.equal(await connect(), 'ws://127.0.0.1:43210/token=/ws');
    assert.equal(adb.adbExec.mock.callCount(), 1);
    await driver.deleteSession();
    assert.equal(adb.removePortForward.mock.callCount(), 0);
  });
}

it('leaves a borrowed forward in place when the VM port changes', async () => {
  const {driver, adb, connect} = fixture();
  adb.adbExec.mock.mockImplementationOnce(async () => {
    throw bindError;
  });
  adb.getForwardList = async () => ['device tcp:43210 tcp:43210', 'device tcp:45678 tcp:45678'];
  await connect();
  await connect({observatoryWsUri: 'ws://127.0.0.1:45678/ws'});
  assert.equal(adb.removePortForward.mock.callCount(), 0);
  await driver.deleteSession();
  assert.deepEqual(
    adb.removePortForward.mock.calls.map((c) => c.arguments),
    [['45678']],
  );
});

it('preserves the UiAutomator2 forward on the same device during allocation and teardown', async () => {
  const adb = mockAdb(new Error('cannot rebind existing socket'));
  const forwarder = new AndroidVmForwarder({adb}, noopLog);
  adb.getForwardList = async () => [
    'device tcp:8200 tcp:6790',
    ...(adb.adbExec.mock.callCount() > 1 ? ['device tcp:51234 tcp:8200'] : []),
  ];
  assert.equal(await forwarder.connect('8200'), '51234');
  assert.equal(adb.removePortForward.mock.callCount(), 0);
  await forwarder.stop();
  assert.deepEqual(
    adb.removePortForward.mock.calls.map((c) => c.arguments),
    [['51234']],
  );
});

it('fails an explicit port conflict without touching a different target on this device', async () => {
  const {driver, adb, connect} = fixture(bindError);
  adb.getForwardList = async () => ['device tcp:8200 tcp:6790'];
  await assert.rejects(connect({forwardingPort: 8200}), (e) => e === bindError);
  await driver.deleteSession();
  assert.equal(adb.adbExec.mock.callCount(), 1);
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('retries a failed ownership check and leaves a changed target alone', async () => {
  const {driver, adb, connect} = fixture();
  await connect();
  let attempts = 0;
  adb.getForwardList = async () => {
    if (++attempts === 1) {
      throw new Error('device offline');
    }
    return ['device tcp:43210 tcp:6790'];
  };
  await driver.deleteSession();
  assert.equal(attempts, 2);
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('warns and skips removal if neither lookup can confirm ownership', async (t) => {
  const {driver, adb, connect} = fixture();
  await connect();
  const warn = t.mock.method(driver.log, 'warn', () => {});
  const list = t.mock.method(adb, 'getForwardList', async () => {
    throw new Error('device offline');
  });
  await driver.deleteSession();
  assert.equal(list.mock.callCount(), 2);
  assert.equal(adb.removePortForward.mock.callCount(), 0);
  assert.match(String(warn.mock.calls[0].arguments[0]), /43210/);
});

it('retries a transient lookup failure when the preferred port is unavailable', async () => {
  const {adb, connect} = fixture(bindError);
  let attempts = 0;
  adb.getForwardList = async () => {
    if (++attempts === 1) {
      throw new Error('device offline');
    }
    return ['device tcp:43210 tcp:43210'];
  };
  assert.equal(await connect(), 'ws://127.0.0.1:43210/token=/ws');
  assert.equal(attempts, 2);
});

it('continues reconnecting if the previous listener disappeared during removal', async () => {
  const {adb, connect} = fixture();
  adb.getForwardList = async () => ['device tcp:43210 tcp:43210'];
  await connect();
  adb.removePortForward.mock.mockImplementationOnce(async () => {
    throw new Error("adb: error: listener 'tcp:43210' not found");
  });
  assert.equal(await connect({observatoryWsUri: 'ws://127.0.0.1:45678/ws'}), 'ws://127.0.0.1:45678/ws');
});

for (const failure of ['list', 'remove']) {
  it(`retains the old forward for teardown after a failed reconnect ${failure}`, async () => {
    const {adb, driver, connect} = fixture();
    let offline = false;
    adb.getForwardList = async () => {
      if (offline && failure === 'list') {
        throw new Error('device offline');
      }
      return ['device tcp:43210 tcp:43210'];
    };
    adb.removePortForward.mock.mockImplementation(async () => {
      if (offline) {
        throw new Error('device offline');
      }
    });
    await connect();
    offline = true;
    await assert.rejects(connect({observatoryWsUri: 'ws://127.0.0.1:45678/ws'}), /offline/);
    offline = false;
    await driver.deleteSession();
    assert.equal(adb.removePortForward.mock.callCount(), failure === 'list' ? 1 : 2);
    assert.deepEqual(adb.removePortForward.mock.calls.at(-1)?.arguments, ['43210']);
  });
}

it('reads an allocated port from noisy ADB output', async () => {
  const {connect} = fixture(bindError, 'adb server starting\r\n51234\r\ndone\n');
  assert.equal(await connect(), 'ws://127.0.0.1:51234/token=/ws');
});

it('recovers only a newly added forward if tcp:0 prints no port', async () => {
  const {driver, adb, connect} = fixture(undefined, '');
  const existing = ['device tcp:54321 tcp:43210', 'other tcp:55555 tcp:43210'];
  adb.getForwardList = async () =>
    adb.adbExec.mock.callCount() ? [...existing, 'device tcp:51234 tcp:43210'] : existing;
  assert.equal(await connect({forwardingPort: 0}), 'ws://127.0.0.1:51234/token=/ws');
  await driver.deleteSession();
  assert.deepEqual(
    adb.removePortForward.mock.calls.map((c) => c.arguments),
    [['51234']],
  );
});

it('does not claim ambiguous allocations and recommends upgrading platform-tools', async () => {
  const {driver, adb, connect} = fixture(undefined, '');
  adb.getForwardList = async () =>
    adb.adbExec.mock.callCount() ? ['device tcp:54321 tcp:43210', 'device tcp:51234 tcp:43210'] : [];
  await assert.rejects(connect({forwardingPort: 0}), /may remain.*platform-tools/i);
  await driver.deleteSession();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('does not classify unrelated tcp errors as listener conflicts', async () => {
  const error = new Error("cannot bind 'tcp:43210'");
  const {connect, adb} = fixture(error);
  await assert.rejects(connect(), (err) => err === error);
  assert.equal(adb.adbExec.mock.callCount(), 1);
});

it('removes a port allocated after deleteSession exactly once without publishing a URL', async () => {
  const {driver, adb, caps} = fixture();
  Object.assign(caps, {forwardingPort: 0});
  const started = Promise.withResolvers<void>();
  const allocated = Promise.withResolvers<string>();
  adb.adbExec.mock.mockImplementation(async () => {
    started.resolve();
    return allocated.promise;
  });
  const reconnect = driver.execute('flutter:connectObservatoryWsUrl', []).catch((e: Error) => e);
  await started.promise;
  await driver.deleteSession();
  allocated.resolve('51234');
  assert.match(String(await reconnect), /stopped/i);
  assert.equal(await driver.execute('flutter:getVMServiceUrl', []), null);
  assert.deepEqual(
    adb.removePortForward.mock.calls.map((c) => c.arguments),
    [['51234']],
  );
});

it('rechecks the mapping if stop races with a failed removal during replacement', async () => {
  const adb = mockAdb();
  adb.getForwardList = async () => ['device tcp:43210 tcp:43210'];
  const forwarder = new AndroidVmForwarder({adb}, noopLog);
  await forwarder.connect('43210');
  const started = Promise.withResolvers<void>();
  const removal = Promise.withResolvers<void>();
  adb.removePortForward.mock.mockImplementationOnce(async () => {
    started.resolve();
    return removal.promise;
  });
  const replacing = forwarder.connect('45678');
  await started.promise;
  await forwarder.stop();
  adb.getForwardList = async () => ['device tcp:43210 tcp:6790'];
  removal.reject(new Error('offline'));
  await assert.rejects(replacing, /offline/);
  assert.equal(adb.removePortForward.mock.callCount(), 1);
  assert.equal(adb.adbExec.mock.callCount(), 1);
});

it('does not open a new forward after stop', async () => {
  const adb = mockAdb();
  const forwarder = new AndroidVmForwarder({adb}, noopLog);
  await forwarder.stop();
  await assert.rejects(forwarder.connect('43210'), /stopped/);
  assert.equal(adb.adbExec.mock.callCount(), 0);
});
