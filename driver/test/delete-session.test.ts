import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {it, mock} from 'node:test';

import {FlutterDriver} from '../lib/driver.js';
import {AndroidSession} from '../lib/platforms/android.js';
import {withForward} from './server.js';

function forwards(...ports: string[]) {
  return {
    curDeviceId: 'device',
    getForwardList: async () => ports.map((port) => `device tcp:${port} tcp:${port}`),
  };
}

// An Android session that forwarded a port for the Dart VM service.
async function androidSession(removePortForward: () => Promise<void>) {
  const warnings: string[] = [];
  const proxydriver = {
    eventEmitter: new EventEmitter(),
    adb: withForward({
      ...forwards('51234'),
      forwardPort: async () => {},
      removePortForward: mock.fn(removePortForward),
    }),
    deleteSession: mock.fn(async () => {}),
  };
  const driver = new FlutterDriver({}, false);
  driver.sessionId = 'test-session';
  driver._internalCaps = {...driver.caps, platformName: 'Android'};
  driver._proxydriver = proxydriver as unknown as FlutterDriver['_proxydriver'];
  const session = new AndroidSession(
    proxydriver as never,
    {platformName: 'Android', observatoryWsUri: 'ws://127.0.0.1:51234/ws', skipPortForward: false},
    driver.log,
  );
  await session.resolveVmServiceUrl();
  driver._platformSession = session;
  driver._connectedVmServiceUrl = 'ws://127.0.0.1:51234/ws';
  mock.method(driver.log, 'warn', (message: string) => warnings.push(message));
  return {driver, proxydriver, warnings};
}

it('deleteSession removes the port forward and deletes the proxy session', async () => {
  const {driver, proxydriver, warnings} = await androidSession(async () => {});

  await driver.deleteSession();

  assert.deepEqual(proxydriver.adb.removePortForward.mock.calls[0].arguments, ['51234']);
  assert.equal(proxydriver.deleteSession.mock.callCount(), 1);
  assert.equal(driver._proxydriver, null);
  assert.equal(driver.sessionId, null);
  assert.deepEqual(warnings, []);
});

it('deleteSession still deletes the proxy session when the port forward cannot be removed', async () => {
  const {driver, proxydriver, warnings} = await androidSession(async () => {
    throw new Error('device offline');
  });

  await driver.deleteSession();

  assert.equal(proxydriver.adb.removePortForward.mock.callCount(), 1);
  assert.equal(proxydriver.deleteSession.mock.callCount(), 1);
  assert.equal(driver._proxydriver, null);
  assert.equal(driver._connectedVmServiceUrl, null);
  assert.equal(driver.sessionId, null);
  assert.deepEqual(warnings, ['ADB forward tcp:51234 may still be active after final cleanup failed: device offline']);
});

it('releases replaced forwards and never removes a port that failed to forward', async () => {
  const removed: string[] = [];
  const adb = {
    curDeviceId: 'device',
    getForwardList: async () => [
      'device tcp:33001 tcp:33001',
      'device tcp:33002 tcp:33002',
      'other tcp:33003 tcp:33003',
    ],
    forwardPort: async (port: string) => {
      if (port === '33003') {
        throw new Error('busy');
      }
    },
    removePortForward: async (port: string) => removed.push(port),
  };
  const caps = {observatoryWsUri: 'ws://localhost:33001/ws', skipPortForward: false};
  const session = new AndroidSession({adb: withForward(adb)} as never, caps, new FlutterDriver({}, false).log);
  await session.resolveVmServiceUrl();
  await session.resolveVmServiceUrl();
  assert.deepEqual(removed, []);
  caps.observatoryWsUri = 'ws://localhost:33002/ws';
  await session.resolveVmServiceUrl();
  assert.deepEqual(removed, ['33001']);
  caps.observatoryWsUri = 'ws://localhost:33003/ws';
  await assert.rejects(session.resolveVmServiceUrl(), /busy/);
  await session.stop();
  assert.deepEqual(removed, ['33001', '33002']);
});

it('removes a forward that finishes after stop', async () => {
  const pending = Promise.withResolvers<void>();
  const adb = {...forwards('33001'), forwardPort: () => pending.promise, removePortForward: mock.fn(async () => {})};
  const session = new AndroidSession(
    {adb: withForward(adb)} as never,
    {observatoryWsUri: 'ws://localhost:33001/ws', skipPortForward: false},
    new FlutterDriver({}, false).log,
  );
  const result = session.resolveVmServiceUrl();
  await Promise.resolve();
  const stop = session.stop();
  pending.resolve();
  await Promise.all([stop, assert.rejects(result, /stopped/)]);
  assert.equal(adb.removePortForward.mock.callCount(), 1);
});

it('shares in-flight cleanup with stop and does not connect after teardown', async () => {
  const pending = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const removed: string[] = [];
  const adb = {
    ...forwards('33001', '33002'),
    forwardPort: async () => {},
    removePortForward: async (port: string) => {
      removed.push(port);
      if (port === '33001') {
        started.resolve();
        await pending.promise;
      }
    },
  };
  const caps = {observatoryWsUri: 'ws://localhost:33001/ws', skipPortForward: false};
  const session = new AndroidSession({adb: withForward(adb)} as never, caps, new FlutterDriver({}, false).log);
  await session.resolveVmServiceUrl();
  caps.observatoryWsUri = 'ws://localhost:33002/ws';
  const replacement = session.resolveVmServiceUrl();
  await started.promise;
  const stop = session.stop();
  pending.resolve();
  await Promise.all([assert.rejects(replacement, /stopped/), stop]);
  assert.deepEqual(removed, ['33001', '33002']);
});

it('forgets missing listeners and bounds retries for other ADB failures', async () => {
  const attempts: string[] = [];
  const warnings: string[] = [];
  const adb = {
    ...forwards('33001', '33002', '33003', '33004', '33005'),
    forwardPort: async () => {},
    removePortForward: async (port: string) => {
      attempts.push(port);
      if (port === '33001') {
        throw new Error("adb: error: listener 'tcp:33001' not found");
      }
      if (port === '33002') {
        throw new Error('offline');
      }
    },
  };
  const caps = {observatoryWsUri: '', skipPortForward: false};
  const session = new AndroidSession({adb: withForward(adb)} as never, caps, {
    warn: (msg: string) => warnings.push(msg),
  } as never);
  for (const port of [33001, 33002, 33003, 33004, 33005]) {
    caps.observatoryWsUri = `ws://localhost:${port}/ws`;
    await session.resolveVmServiceUrl();
  }
  await session.stop();
  assert.deepEqual(attempts, ['33001', '33002', '33002', '33003', '33004', '33005']);
  assert.equal(warnings.length, 2);
});

it('cleans up a matching ADB binding after a client timeout', async () => {
  const removePortForward = mock.fn(async (_port: string) => {});
  const adb = {
    curDeviceId: 'device',
    forwardPort: async () => {
      throw new Error('timeout');
    },
    getForwardList: async () => ['device tcp:33001 tcp:33002'],
    removePortForward,
  };
  const session = new AndroidSession(
    {adb: withForward(adb)} as never,
    {observatoryWsUri: 'ws://localhost:33002/ws', forwardingPort: 33001, skipPortForward: false},
    new FlutterDriver({}, false).log,
  );
  await assert.rejects(session.resolveVmServiceUrl(), /timeout/);
  await session.stop();
  assert.deepEqual(
    removePortForward.mock.calls.map((c) => c.arguments),
    [['33001']],
  );
});

it('serializes A to B to A when removing the first binding is slow', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const calls: string[] = [];
  const adb = {
    ...forwards('33001', '33002'),
    forwardPort: async (port: string) => {
      calls.push('bind ' + port);
    },
    removePortForward: async (port: string) => {
      calls.push('remove ' + port);
      started.resolve();
      await release.promise;
    },
  };
  const caps = {observatoryWsUri: 'ws://localhost:33001/ws', skipPortForward: false};
  const session = new AndroidSession({adb: withForward(adb)} as never, caps, new FlutterDriver({}, false).log);
  await session.resolveVmServiceUrl();
  caps.observatoryWsUri = 'ws://localhost:33002/ws';
  const b = session.resolveVmServiceUrl();
  await started.promise;
  caps.observatoryWsUri = 'ws://localhost:33001/ws';
  const a = session.resolveVmServiceUrl();
  release.resolve();
  await Promise.all([a, b]);
  await session.stop();
  assert.deepEqual(calls, ['bind 33001', 'bind 33002', 'remove 33001', 'bind 33001', 'remove 33002', 'remove 33001']);
});

it('rechecks an ambiguous binding at shutdown when ADB was unavailable', async () => {
  let queries = 0;
  const adb = {
    curDeviceId: 'device',
    forwardPort: async () => {
      throw new Error('timeout');
    },
    getForwardList: async () => {
      if (++queries === 1) {
        throw new Error('offline');
      }
      return ['device tcp:33001 tcp:33001'];
    },
    removePortForward: mock.fn(async () => {}),
  };
  const session = new AndroidSession(
    {adb: withForward(adb)} as never,
    {observatoryWsUri: 'ws://localhost:33001/ws', skipPortForward: false},
    new FlutterDriver({}, false).log,
  );
  await assert.rejects(session.resolveVmServiceUrl(), /timeout/);
  await session.stop();
  assert.equal(adb.removePortForward.mock.callCount(), 1);
});

it('leaves reassigned forwards alone on replacement and shutdown', async () => {
  const adb = {
    curDeviceId: 'device',
    forwardPort: async () => {},
    getForwardList: async () => ['device tcp:33001 tcp:44001', 'other tcp:33002 tcp:33002'],
    removePortForward: mock.fn(async () => {}),
  };
  const caps = {observatoryWsUri: 'ws://localhost:33001/ws', skipPortForward: false};
  const session = new AndroidSession({adb: withForward(adb)} as never, caps, new FlutterDriver({}, false).log);
  await session.resolveVmServiceUrl();
  caps.observatoryWsUri = 'ws://localhost:33002/ws';
  await session.resolveVmServiceUrl();
  await session.stop();
  assert.equal(adb.removePortForward.mock.callCount(), 0);
});

for (const serial of [undefined, 'device']) {
  it(`skips cleanup and warns when the device serial is ${serial ? 'changed' : 'missing'}`, async () => {
    const warn = mock.fn((_message: string) => {});
    const adb = {
      curDeviceId: serial,
      forwardPort: async () => {},
      getForwardList: async () => {
        adb.curDeviceId = 'other';
        return ['device tcp:33001 tcp:33001'];
      },
      removePortForward: mock.fn(async () => {}),
    };
    const session = new AndroidSession(
      {adb: withForward(adb)} as never,
      {observatoryWsUri: 'ws://localhost:33001/ws', skipPortForward: false},
      {warn} as never,
    );
    await session.resolveVmServiceUrl();
    await session.stop();
    assert.equal(adb.removePortForward.mock.callCount(), 0);
    assert.match(warn.mock.calls[0].arguments[0], /serial/);
  });
}

for (const target of ['40000', '40001', '40002']) {
  it(`checks the actual target ${target} after a fixed-port rebind times out`, async () => {
    const adb = {
      curDeviceId: 'device',
      forwardPort: async (_local: string, remote: string) => {
        if (remote === '40001') {
          throw new Error('timeout');
        }
      },
      getForwardList: async () => [`device tcp:8888 tcp:${target}`],
      removePortForward: mock.fn(async (_port: string) => {}),
    };
    const caps = {observatoryWsUri: 'ws://localhost:40000/ws', skipPortForward: false, forwardingPort: 8888};
    const session = new AndroidSession({adb: withForward(adb)} as never, caps, new FlutterDriver({}, false).log);
    await session.resolveVmServiceUrl();
    caps.observatoryWsUri = 'ws://localhost:40001/ws';
    await assert.rejects(session.resolveVmServiceUrl(), /timeout/);
    assert.equal(adb.removePortForward.mock.callCount(), target === '40001' ? 1 : 0);
    await session.stop();
    assert.deepEqual(
      adb.removePortForward.mock.calls.map((c) => c.arguments),
      target === '40002' ? [] : [['8888']],
    );
  });
}
