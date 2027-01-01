import assert from 'node:assert/strict';
import {it, mock} from 'node:test';

import {AndroidSession} from '../lib/platforms/android.js';

const REBIND_ERROR = 'adb: error: cannot rebind existing socket';
const VM_PORT = '8200';

/** An ADB server whose forwards are shared by all of its clients, as `host port -> [device, target]`. */
function fakeAdb(forwards: Record<string, [string, string]> = {}) {
  const table = new Map(Object.entries(forwards));
  const bind = (local: string, remote: string) => table.set(local, ['device', `tcp:${remote}`]);
  return {
    table,
    curDeviceId: 'device',
    adbExec: mock.fn(async (args: string[]): Promise<string> => {
      const [local, remote] = args.slice(-2).map((spec) => spec.replace('tcp:', ''));
      if (local === '0') {
        bind('51234', remote);
        return '51234\n';
      }
      assert.ok(args.includes('--no-rebind'), 'a port that may be taken must not be rebound');
      if (table.has(local)) {
        throw new Error(REBIND_ERROR);
      }
      bind(local, remote);
      return '';
    }),
    forwardPort: mock.fn(async (local: string, remote: string) => void bind(local, remote)),
    getForwardList: mock.fn(async () => [...table].map(([local, [serial, to]]) => `${serial} tcp:${local} ${to}`)),
    removePortForward: mock.fn(async (local: string) => void table.delete(local)),
  };
}

function fixture(adb: ReturnType<typeof fakeAdb>, forwardingPort?: number) {
  const caps = {observatoryWsUri: '', skipPortForward: false, forwardingPort};
  const log = {debug: mock.fn(), info: mock.fn(), warn: mock.fn()};
  const session = new AndroidSession({adb} as never, caps, log as never);
  /** Connects to the VM on the given device port and returns the host port. */
  const connect = async (remote = VM_PORT) => {
    caps.observatoryWsUri = `ws://127.0.0.1:${remote}/ws`;
    return new URL(await session.resolveVmServiceUrl()).port;
  };
  return {session, connect, log};
}

it('uses the VM port on the host when it is free', async () => {
  const adb = fakeAdb();
  const {session, connect} = fixture(adb);
  assert.equal(await connect(), VM_PORT);
  await session.stop();
  assert.equal(adb.table.size, 0);
});

it('asks ADB for a port when UiAutomator2 holds the default one, and leaves its forward alone', async () => {
  const adb = fakeAdb({[VM_PORT]: ['device', 'tcp:6790']});
  const {session, connect} = fixture(adb);
  assert.equal(await connect(), '51234');
  assert.deepEqual(adb.table.get(VM_PORT), ['device', 'tcp:6790']);
  assert.deepEqual(adb.table.get('51234'), ['device', `tcp:${VM_PORT}`]);
  await session.stop();
  assert.deepEqual([...adb.table.keys()], [VM_PORT]);
});

it('asks ADB for a port when another process or device holds the default one', async () => {
  const other = fakeAdb({[VM_PORT]: ['other', `tcp:${VM_PORT}`]});
  assert.equal(await fixture(other).connect(), '51234');
  assert.deepEqual(other.table.get(VM_PORT), ['other', `tcp:${VM_PORT}`]);

  const busy = fakeAdb();
  busy.adbExec.mock.mockImplementationOnce(async () => {
    throw new Error('adb: error: cannot bind listener: Address already in use');
  });
  assert.equal(await fixture(busy).connect(), '51234');
});

it('still asks ADB for a port when the holder of the default one cannot be looked up', async () => {
  const adb = fakeAdb({[VM_PORT]: ['device', 'tcp:6790']});
  adb.getForwardList.mock.mockImplementationOnce(async () => {
    throw new Error('offline');
  });
  assert.equal(await fixture(adb).connect(), '51234');
});

it('asks ADB for a port when forwardingPort is zero', async () => {
  const adb = fakeAdb();
  assert.equal(await fixture(adb, 0).connect(), '51234');
  assert.equal(adb.adbExec.mock.callCount(), 1);
});

it('names the holder of a requested port and leaves its forward alone', async () => {
  const adb = fakeAdb({9999: ['device', 'tcp:41111']});
  const {session, connect} = fixture(adb, 9999);
  await assert.rejects(connect('43210'), (err: Error) => {
    assert.match(err.message, /host port 9999 .* port 43210\. .* forwarded to tcp:41111 on device device\./);
    assert.match(err.message, /adb forward --list/);
    assert.match(err.message, /adb forward --remove tcp:9999/);
    assert.equal((err.cause as Error).message, REBIND_ERROR);
    return true;
  });
  await session.stop();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
  assert.equal(adb.forwardPort.mock.callCount(), 0);
  assert.deepEqual([...adb.table], [['9999', ['device', 'tcp:41111']]]);
});

it('reports the ADB error for a requested port when the holder is unknown', async () => {
  const adb = fakeAdb({9999: ['device', 'tcp:41111']});
  adb.getForwardList.mock.mockImplementation(async () => {
    throw new Error('offline');
  });
  await assert.rejects(fixture(adb, 9999).connect(), (err: Error) => {
    assert.match(err.message, /host port 9999 .*adb forward --list.* adb: error: cannot rebind existing socket$/);
    assert.doesNotMatch(err.message, /--remove/);
    return true;
  });
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

for (const requested of [undefined, Number(VM_PORT)]) {
  it(`uses but never removes a matching forward of another client (forwardingPort ${requested})`, async () => {
    const adb = fakeAdb({[VM_PORT]: ['device', `tcp:${VM_PORT}`]});
    const {session, connect} = fixture(adb, requested);
    assert.equal(await connect(), VM_PORT);
    assert.equal(await connect(), VM_PORT);
    await session.stop();
    assert.equal(adb.removePortForward.mock.callCount(), 0);
    assert.equal(adb.table.size, 1);
  });
}

for (const lookup of ['works', 'fails once']) {
  it(`keeps a borrowed forward when a reconnect times out and the next lookup ${lookup}`, async () => {
    const adb = fakeAdb({9999: ['device', 'tcp:40001']});
    const {session, connect} = fixture(adb, 9999);
    assert.equal(await connect('40001'), '9999');
    adb.adbExec.mock.mockImplementationOnce(async () => {
      if (lookup === 'fails once') {
        adb.getForwardList.mock.mockImplementationOnce(async () => {
          throw new Error('offline');
        });
      }
      throw new Error('timeout');
    });
    await assert.rejects(connect('40001'), /timeout/);
    await session.stop();
    assert.equal(adb.removePortForward.mock.callCount(), 0);
    assert.deepEqual([...adb.table], [['9999', ['device', 'tcp:40001']]]);
  });
}

for (const borrow of [true, false]) {
  it(`forgets ownership after a takeover followed by a ${borrow ? 'borrow' : 'conflict'}`, async () => {
    const adb = fakeAdb();
    const {session, connect} = fixture(adb, 9999);
    await connect('40001');
    adb.table.set('9999', ['device', 'tcp:40002']);
    if (borrow) {
      assert.equal(await connect('40002'), '9999');
    } else {
      await assert.rejects(connect('40003'), /forwarded to tcp:40002/);
    }
    adb.table.set('9999', ['device', 'tcp:40001']);
    await session.stop();
    assert.equal(adb.removePortForward.mock.callCount(), 0);
    assert.deepEqual(adb.table.get('9999'), ['device', 'tcp:40001']);
  });
}

it('refuses to rebind a pinned port to a new VM target and cleans up the original forward', async () => {
  const adb = fakeAdb();
  const {session, connect} = fixture(adb, 9999);
  await connect('40001');
  await assert.rejects(connect('40002'), /appium:forwardingPort.*0/);
  assert.deepEqual(adb.table.get('9999'), ['device', 'tcp:40001']);
  await session.stop();
  assert.equal(adb.table.size, 0);
});

it('does not take back a requested port that another client has claimed', async () => {
  const adb = fakeAdb();
  const {session, connect} = fixture(adb, 9999);
  await connect('40001');
  adb.table.set('9999', ['device', 'tcp:6790']);
  await assert.rejects(connect('40002'), /forwarded to tcp:6790/);
  await session.stop();
  assert.deepEqual([...adb.table], [['9999', ['device', 'tcp:6790']]]);
});

it('replaces an allocated forward when the VM port changes', async () => {
  const adb = fakeAdb({[VM_PORT]: ['device', 'tcp:6790']});
  const {session, connect} = fixture(adb);
  assert.equal(await connect(), '51234');
  assert.equal(await connect('40002'), '40002');
  assert.deepEqual([...adb.table.keys()], [VM_PORT, '40002']);
  await session.stop();
  assert.deepEqual([...adb.table.keys()], [VM_PORT]);
});

it('does not ask for another port after an unrelated ADB failure', async () => {
  const adb = fakeAdb();
  adb.adbExec.mock.mockImplementation(async () => {
    throw new Error('device offline');
  });
  await assert.rejects(fixture(adb).connect(), /^Error: device offline$/);
  assert.equal(adb.adbExec.mock.callCount(), 1);
});

it('finds the allocated port among ADB diagnostics', async () => {
  const adb = fakeAdb();
  adb.adbExec.mock.mockImplementation(async () => '* daemon started successfully\r\n51234\r\n\r\n');
  assert.equal(await fixture(adb, 0).connect(), '51234');
});

for (const output of ['', 'not a port', '0', '65536']) {
  it(`explains what to do when ADB prints "${output}" instead of a port`, async () => {
    const adb = fakeAdb();
    adb.adbExec.mock.mockImplementation(async () => output);
    const {session, connect} = fixture(adb, 0);
    await assert.rejects(connect(), /did not report the port .* tcp:8200 may remain, see 'adb forward --list'/);
    await session.stop();
    assert.equal(adb.removePortForward.mock.callCount(), 0);
  });
}

it('removes an allocated forward that arrives after stop', async () => {
  const adb = fakeAdb();
  const pending = Promise.withResolvers<void>();
  adb.adbExec.mock.mockImplementation(async () => {
    await pending.promise;
    adb.table.set('51234', ['device', `tcp:${VM_PORT}`]);
    return '51234';
  });
  const {session, connect} = fixture(adb, 0);
  const connected = assert.rejects(connect(), /stopped/);
  await Promise.resolve();
  const stopped = session.stop();
  pending.resolve();
  await Promise.all([connected, stopped]);
  assert.equal(adb.table.size, 0);
});

it('leaves a matching forward alone when the first bind times out', async () => {
  const adb = fakeAdb({9999: ['device', 'tcp:40001']});
  const {session, connect} = fixture(adb, 9999);
  adb.adbExec.mock.mockImplementationOnce(async () => {
    throw new Error('timeout');
  });
  await assert.rejects(connect('40001'), /timeout/);
  await session.stop();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
  assert.deepEqual(adb.table.get('9999'), ['device', 'tcp:40001']);
});

for (const owned of [true, false]) {
  it(`retries a failed lookup on reconnect to an ${owned ? 'owned' : 'external'} pinned forward`, async () => {
    const adb = fakeAdb(owned ? {} : {9999: ['device', 'tcp:40001']});
    const {session, connect} = fixture(adb, 9999);
    await connect('40001');
    adb.getForwardList.mock.mockImplementationOnce(async () => {
      throw new Error('offline');
    });
    assert.equal(await connect('40001'), '9999');
    await session.stop();
    assert.equal(adb.table.has('9999'), !owned);
  });
}

for (const requested of [0, undefined]) {
  it(`reuses a verified allocated forward on reconnect (forwardingPort ${requested})`, async () => {
    const adb = fakeAdb({[VM_PORT]: ['device', 'tcp:6790']});
    const {session, connect} = fixture(adb, requested);
    const port = await connect();
    const calls = adb.adbExec.mock.callCount();
    assert.equal(await connect(), port);
    assert.equal(adb.adbExec.mock.callCount(), calls);
    await session.stop();
    assert.deepEqual([...adb.table.keys()], [VM_PORT]);
  });
}

for (const remote of ['40001', '40002']) {
  it(`preserves a listener claimed after the lookup when reconnecting to ${remote}`, async () => {
    const adb = fakeAdb();
    const {session, connect} = fixture(adb, 9999);
    await connect('40001');
    adb.getForwardList.mock.mockImplementationOnce(async () => {
      adb.table.set('9999', ['device', 'tcp:6790']);
      return ['device tcp:9999 tcp:40001'];
    });
    if (remote === '40001') {
      assert.equal(await connect(remote), '9999');
    } else {
      await assert.rejects(connect(remote), /appium:forwardingPort.*0/);
    }
    assert.equal(adb.forwardPort.mock.callCount(), 0);
    assert.deepEqual(adb.table.get('9999'), ['device', 'tcp:6790']);
    await session.stop();
    assert.deepEqual(adb.table.get('9999'), ['device', 'tcp:6790']);
  });
}

it('does not reuse or remove an allocated port taken by another device', async () => {
  const adb = fakeAdb();
  const {session, connect} = fixture(adb, 0);
  const local = await connect();
  adb.table.set(local, ['other', 'tcp:8200']);
  adb.adbExec.mock.mockImplementationOnce(async () => {
    adb.table.set('51235', ['device', 'tcp:8200']);
    return '51235';
  });
  assert.equal(await connect(), '51235');
  await session.stop();
  assert.deepEqual([...adb.table], [[local, ['other', 'tcp:8200']]]);
});

it('forgets a missing mapping even if another client later recreates it', async () => {
  const adb = fakeAdb();
  const {session, connect} = fixture(adb, 9999);
  await connect('40001');
  adb.getForwardList.mock.mockImplementationOnce(async () => {
    adb.table.delete('9999');
    return [];
  });
  await assert.rejects(connect('40002'), /Cannot forward host port/);
  adb.table.set('9999', ['device', 'tcp:40001']);
  await session.stop();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

it('can acquire and clean up a pinned port once the previous listener is gone', async () => {
  const adb = fakeAdb();
  const {session, connect} = fixture(adb, 9999);
  await connect('40001');
  await assert.rejects(connect('40002'), /appium:forwardingPort/);
  adb.table.delete('9999');
  assert.equal(await connect('40002'), '9999');
  assert.deepEqual(adb.table.get('9999'), ['device', 'tcp:40002']);
  await session.stop();
  assert.equal(adb.table.size, 0);
});
