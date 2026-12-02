import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {it} from 'node:test';

import {Server} from 'rpc-websockets';

import {execute} from '../build/lib/commands/execute.js';
import {getObservatoryWsUri} from '../build/lib/sessions/android.js';
import {LogMonitor} from '../build/lib/sessions/log-monitor.js';

async function fixture(t) {
  const server = new Server({host: '127.0.0.1', port: 0});
  await new Promise((resolve) => server.on('listening', resolve));
  const port = server.wss.address().port;
  server.register('getVM', () => ({isolates: [{id: 'isolates/1'}]}), '/ws');
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');

  const monitor = new LogMonitor(new EventEmitter(), () => true);
  const entry = (pid, remotePort) => ({
    message: `12-01 22:35:16.346  ${pid}  9000 I flutter : The Dart VM service is listening on http://127.0.0.1:${remotePort}/`,
  });
  const adb = {
    listAppProcessIds: async (pkg) => {
      assert.equal(pkg, 'com.example.test');
      return [1234];
    },
    forwardPort: async () => {},
  };
  const driver = {
    internalCaps: {platformName: 'Android', appPackage: 'com.example.test', maxRetryCount: 1},
    log: {info() {}, debug() {}, error() {}},
    proxydriver: {adb},
    _logmon: monitor,
  };
  t.after(async () => {
    driver.socket?.dispose();
    await server.close();
  });
  return {driver, monitor, adb, entry, port};
}

it('attaches to the running Android app using its buffered VM announcement', async (t) => {
  const {driver, monitor, entry, port} = await fixture(t);
  monitor.restoreLastMatch(entry(1234, port));
  await execute.call(driver, 'flutter:connectObservatoryWsUrl', []);
  assert.equal(driver.socket.isolateId, 'isolates/1');
});

it('ignores a buffered announcement from a different Android process', async (t) => {
  const {driver, monitor, entry, port} = await fixture(t);
  monitor.restoreLastMatch(entry(4321, port));
  await assert.rejects(execute.call(driver, 'flutter:connectObservatoryWsUrl', []), /No observatory URL/);
});

it('keeps a new announcement received while trying the cached endpoint', async (t) => {
  const {driver, monitor, adb, entry, port} = await fixture(t);
  monitor.restoreLastMatch(entry(1234, 1));
  adb.forwardPort = async (_local, remote) => {
    if (remote === '1') {
      monitor.clearlastMatch();
      monitor.restoreLastMatch(entry(1234, port));
      throw new Error('Old endpoint unavailable');
    }
  };
  await execute.call(driver, 'flutter:connectObservatoryWsUrl', []);
  assert.equal(driver.connectedVmServiceUrl, `ws://127.0.0.1:${port}/ws`);
});

it('clears a buffered announcement when direct URL discovery requests fresh logs', async (t) => {
  const {driver, monitor, entry, port} = await fixture(t);
  monitor.restoreLastMatch(entry(1234, port));
  await assert.rejects(
    getObservatoryWsUri.call(driver, driver.proxydriver, driver.internalCaps, true),
    /No observatory URL/,
  );
  assert.equal(monitor.lastMatch, null);
});
