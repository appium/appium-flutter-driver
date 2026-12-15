import assert from 'node:assert/strict';
import {it, mock} from 'node:test';

import {FlutterDriver} from '../lib/driver.js';
import {AndroidSession} from '../lib/platforms/android.js';
import {FakeVmService, tcpPort} from './server.js';

const bindError = new Error('adb: error: cannot bind listener: Address already in use');

function fixture(firstError?: Error, allocated = '51234\n') {
  const driver = new FlutterDriver({}, false);

  const adb = {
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
  it(`reclaims a matching forward after a crash (${'forwardingPort' in options ? 'explicit' : 'default'} port)`, async () => {
    const {driver, adb, connect} = fixture(new Error('cannot rebind existing socket'));
    adb.getForwardList = async () => ['device tcp:43210 tcp:43210'];
    assert.equal(await connect(options), 'ws://127.0.0.1:43210/token=/ws');
    assert.equal(adb.adbExec.mock.callCount(), 1);
    await driver.deleteSession();
    assert.deepEqual(
      adb.removePortForward.mock.calls.map((c) => c.arguments),
      [['43210']],
    );
  });
}

it('retries the pinned port after removing a stale mapping for this device', async () => {
  const {adb, connect} = fixture();
  adb.adbExec.mock.mockImplementationOnce(async () => {
    throw bindError;
  });
  adb.getForwardList = async () => ['device tcp:49876 tcp:40000'];
  assert.equal(await connect({forwardingPort: 49876}), 'ws://127.0.0.1:49876/token=/ws');
  assert.deepEqual(
    adb.removePortForward.mock.calls.map((c) => c.arguments),
    [['49876']],
  );
  assert.deepEqual(
    adb.adbExec.mock.calls.map((c) => c.arguments[0][2]),
    ['tcp:49876', 'tcp:49876'],
  );
});

it('tries to remove the recorded forward once if listing fails during stop', async () => {
  const {driver, adb, connect} = fixture(bindError);
  await connect();
  adb.getForwardList = async () => {
    throw new Error('Cannot list forwards');
  };
  await driver.deleteSession();
  await driver.deleteSession();
  assert.deepEqual(
    adb.removePortForward.mock.calls.map((c) => c.arguments),
    [['51234']],
  );
});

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
  await assert.rejects(connect({forwardingPort: 0}), /platform-tools/i);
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
