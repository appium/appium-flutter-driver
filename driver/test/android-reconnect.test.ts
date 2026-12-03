import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {it, type TestContext} from 'node:test';

import {Server} from 'rpc-websockets';

import {execute} from '../build/lib/commands/execute.js';
import {getObservatoryWsUri} from '../build/lib/sessions/android.js';
import type {IsolateSocket} from '../build/lib/sessions/isolate_socket.js';
import {LogMonitor, type LogEntry} from '../build/lib/sessions/log-monitor.js';
import {tcpPort} from './server.js';

async function fixture(t: TestContext) {
  const server = new Server({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  const port = tcpPort(server.wss);
  server.register('getVM', () => ({isolates: [{id: 'isolates/1'}]}), '/ws');
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');

  const monitor = new LogMonitor(new EventEmitter(), async () => true);
  const entry = (pid: number, remotePort: number): LogEntry => ({
    timestamp: Date.now(),
    level: 'I',
    message: `12-01 22:35:16.346  ${pid}  9000 I flutter : The Dart VM service is listening on http://127.0.0.1:${remotePort}/`,
  });
  const adb = {
    listAppProcessIds: async (pkg: string) => {
      assert.equal(pkg, 'com.example.test');
      return [1234];
    },
    forwardPort: async (_local: string, _remote: string) => {},
  };
  const driver = {
    internalCaps: {platformName: 'Android', appPackage: 'com.example.test', maxRetryCount: 1},
    log: {info() {}, debug() {}, error() {}},
    proxydriver: {adb},
    _logmon: monitor,
    socket: null as IsolateSocket | null,
    connectedVmServiceUrl: null as string | null,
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
  assert.equal(driver.socket?.isolateId, 'isolates/1');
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
