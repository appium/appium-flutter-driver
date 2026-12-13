import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {afterEach, beforeEach, it} from 'node:test';

import {Server} from 'rpc-websockets';

import {connectIOSSession} from '../build/lib/sessions/ios.js';
import type {IsolateSocket} from '../build/lib/sessions/isolate_socket.js';
import {connectSocket} from '../build/lib/sessions/observatory.js';
import {tcpPort} from './server.js';

const noopLog = {info() {}, debug() {}, warn() {}, error() {}, errorWithException() {}};

let server: Server;
let url: string;
let socket: IsolateSocket | undefined;
let vmRequests: number;
let isolateRequests: string[];
let uiAppearsAfterFirstVm: boolean;

beforeEach(async () => {
  vmRequests = 0;
  isolateRequests = [];
  uiAppearsAfterFirstVm = false;
  server = new Server({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;

  server.register(
    'getVM',
    () => {
      vmRequests++;
      const isolates = [{id: 'isolates/background', name: 'main'}];
      if (!uiAppearsAfterFirstVm || vmRequests > 1) {
        isolates.push({id: 'isolates/ui', name: 'main'});
      }
      return {isolates};
    },
    '/ws',
  );
  server.register(
    'getIsolate',
    ({isolateId}) => {
      isolateRequests.push(isolateId);
      return {
        extensionRPCs: isolateId === 'isolates/ui' || isolateId === 'isolates/explicit' ? ['ext.flutter.driver'] : [],
      };
    },
    '/ws',
  );
});

afterEach(async () => {
  if (socket) {
    socket.dispose();
    socket = undefined;
  }
  for (const client of server.wss.clients) {
    client.terminate();
  }
  await server.close();
});

it('selects the main isolate that exposes ext.flutter.driver when multiple isolates are named main', async () => {
  socket = await connectSocket.call({log: noopLog}, url, {});

  assert.equal(socket?.isolateId, 'isolates/ui');
  assert.equal(vmRequests, 1);
  assert.deepEqual(isolateRequests, ['isolates/background', 'isolates/ui']);
});

it('refreshes automatic isolate discovery until the UI isolate appears', async () => {
  uiAppearsAfterFirstVm = true;
  socket = await connectSocket.call({log: noopLog}, url, {});

  assert.equal(socket?.isolateId, 'isolates/ui');
  assert.equal(vmRequests, 2);
  assert.deepEqual(isolateRequests, ['isolates/background', 'isolates/background', 'isolates/ui']);
});

it('checks only the explicitly configured isolate', async () => {
  socket = await connectSocket.call({log: noopLog}, url, {isolateId: 'isolates/explicit'});

  assert.equal(socket?.isolateId, 'isolates/explicit');
  assert.equal(vmRequests, 0);
  assert.deepEqual(isolateRequests, ['isolates/explicit']);
});

it('passes the configured isolate through the iOS session connection', async () => {
  socket = await connectIOSSession.call({log: noopLog}, {}, {observatoryWsUri: url, isolateId: 'isolates/explicit'});
  assert.equal(socket?.isolateId, 'isolates/explicit');
  assert.equal(vmRequests, 0);
  assert.deepEqual(isolateRequests, ['isolates/explicit']);
});

it('discovers the new UI isolate when an iOS relaunch replaces the pinned isolate', async () => {
  const messages: string[] = [];
  const driver = {log: {...noopLog, info: (message: string) => messages.push(message)}, connectedVmServiceUrl: url};
  socket = await connectIOSSession.call(driver, {}, {observatoryWsUri: url, isolateId: 'isolates/old'});
  assert.equal(socket?.isolateId, 'isolates/ui');
  assert.deepEqual(isolateRequests, ['isolates/background', 'isolates/ui']);
  assert.ok(messages.some((message) => message.includes('isolates/old is unavailable')));
});

it('keeps the VM authentication path out of connection diagnostics', async () => {
  const messages: string[] = [];
  const record = (message: string) => messages.push(message);
  const driver = {log: {...noopLog, info: record, error: record, debug: record}};
  const endpoint = new URL('/test-auth-marker=/ws', url);
  await assert.rejects(connectSocket.call(driver, endpoint.href, {}, {setupTimeoutMs: 150}), (e: Error) => {
    assert.ok(e.message.includes(endpoint.host));
    assert.ok(!e.message.includes('test-auth-marker'));
    return true;
  });
  assert.ok(messages.some((message) => message.includes(endpoint.host)));
  assert.ok(messages.every((message) => !message.includes('test-auth-marker')));
});

it('logs the handshake status and network error code without the VM authentication path', async () => {
  const http = createServer((_req, res) => {
    res.writeHead(403);
    res.end();
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const endpoint = `ws://127.0.0.1:${tcpPort(http)}/test-auth-marker=/ws`;
  const messages: string[] = [];
  const driver = {log: {...noopLog, error: (message: string) => messages.push(message)}};
  try {
    await assert.rejects(connectSocket.call(driver, endpoint, {}), /Cannot connect/);
    assert.match(messages.join(' '), /Unexpected server response: 403/);
  } finally {
    await new Promise<void>((resolve) => http.close(() => resolve()));
  }
  await assert.rejects(connectSocket.call(driver, endpoint, {}), /Cannot connect/);
  assert.match(messages.join(' '), /ECONNREFUSED/);
  assert.ok(messages.every((message) => !message.includes('test-auth-marker')));
});
