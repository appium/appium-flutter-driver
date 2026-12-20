import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {afterEach, beforeEach, it} from 'node:test';

import {IosSession} from '../lib/platforms/ios.js';
import {errorMessage} from '../lib/util/index.js';
import type {IsolateSocket} from '../lib/vm/isolate_socket.js';
import {connectSocket} from '../lib/vm/observatory.js';
import {FakeVmService, noopLog, tcpPort} from './server.js';

let server: FakeVmService;
let url: string;
let socket: IsolateSocket | undefined;
let vmRequests: number;
let isolateRequests: string[];
let uiAppearsAfterFirstVm: boolean;

beforeEach(async () => {
  vmRequests = 0;
  isolateRequests = [];
  uiAppearsAfterFirstVm = false;
  server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;

  server.register('getVM', () => {
    vmRequests++;
    const isolates = [{id: 'isolates/background', name: 'main'}];
    if (!uiAppearsAfterFirstVm || vmRequests > 1) {
      isolates.push({id: 'isolates/ui', name: 'main'});
    }
    return {isolates};
  });
  server.register('getIsolate', ({isolateId}) => {
    isolateRequests.push(isolateId);
    return {
      extensionRPCs: isolateId === 'isolates/ui' || isolateId === 'isolates/explicit' ? ['ext.flutter.driver'] : [],
    };
  });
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
  const session = new IosSession(
    {} as never,
    {observatoryWsUri: url, isolateId: 'isolates/explicit'},
    noopLog as never,
  );
  await session.connect();
  socket = session.transport.socket!;
  assert.equal(socket?.isolateId, 'isolates/explicit');
  assert.equal(vmRequests, 0);
  assert.deepEqual(isolateRequests, ['isolates/explicit']);
});

it('discovers the new UI isolate when an iOS relaunch replaces the pinned isolate', async () => {
  const messages: string[] = [];
  const log = {...noopLog, info: (message: string) => messages.push(message)};
  const session = new IosSession({} as never, {observatoryWsUri: url, isolateId: 'isolates/old'}, log as never);
  session.vmServiceUrl = url;
  await session.connect();
  socket = session.transport.socket!;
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

it('reselects the Flutter isolate before reopening and retries a dropped discovery', {timeout: 8000}, async () => {
  const warnings: string[] = [];
  socket = await connectSocket.call({log: {...noopLog, warn: (m: string) => warnings.push(m)} as never}, url, {});
  const client = socket;
  let attempts = 0;
  server.register('getVM', (_, peer) => {
    if (++attempts === 1) {
      peer.terminate();
      return;
    }
    return {isolates: [{id: 'isolates/explicit', name: 'main'}]};
  });
  server.register('ext.flutter.driver', ({isolateId}) => ({isError: false, response: isolateId}));
  const ready = new Promise<void>((resolve) => client.once('open', resolve));
  for (const peer of server.wss.clients) {
    peer.terminate();
  }
  await ready;
  assert.equal(attempts, 2);
  assert.match(warnings.join(' '), /discovery after reconnect.*closed/i);
  assert.equal((await client.executeSocketCommand({command: 'get_health'})).response, 'isolates/explicit');
});

it('prefers the current isolate and fails client RPCs fast during automatic discovery', {timeout: 6000}, async () => {
  socket = await connectSocket.call({log: noopLog}, url, {});
  const client = socket;
  const probe = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  server.register('getVM', async () => {
    probe.resolve();
    await release.promise;
    return {isolates: [{id: 'isolates/explicit'}, {id: 'isolates/ui'}]};
  });
  const ready = new Promise<void>((resolve) => client.once('open', resolve));
  for (const peer of server.wss.clients) {
    peer.terminate();
  }
  await probe.promise;
  try {
    assert.equal(client.isOpen, true);
    assert.equal(client.isConnected, false);
    await assert.rejects(client.getVM(), /rediscovering.*WebSocket close/);
    await assert.rejects(client.getIsolate(client.isolateId), /rediscovering/);
    await assert.rejects(client.executeSocketCommand({command: 'get_health'}), /rediscovering/);
  } finally {
    release.resolve();
  }
  await ready;
  assert.equal(client.isConnected, true);
  assert.equal(client.isolateId, 'isolates/ui');
});

it('waits on the same replacement connection for a late Flutter extension', {timeout: 6000}, async () => {
  socket = await connectSocket.call({log: noopLog}, url, {});
  let connections = 0;
  server.on('connection', () => connections++);
  let probes = 0;
  server.register('getVM', () => ({isolates: ++probes === 1 ? [] : [{id: 'isolates/ui'}]}));
  const ready = new Promise<void>((resolve) => socket?.once('open', resolve));
  for (const peer of server.wss.clients) {
    peer.terminate();
  }
  await ready;
  assert.equal(connections, 1);
  assert.equal(probes, 2);
  assert.equal(socket.isolateId, 'isolates/ui');
});

it('rechecks a known isolate when its extension registers late', {timeout: 6000}, async () => {
  socket = await connectSocket.call({log: noopLog}, url, {});
  const client = socket;
  let probes = 0;
  let checks = 0;
  server.register('getVM', () => {
    probes++;
    return {isolates: [{id: 'isolates/ui'}]};
  });
  server.register('getIsolate', () => ({extensionRPCs: ++checks === 1 ? [] : ['ext.flutter.driver']}));
  const ready = new Promise<void>((resolve) => client.once('open', resolve));
  for (const peer of server.wss.clients) {
    peer.terminate();
  }
  await ready;
  assert.equal(probes, 2);
  assert.equal(checks, 2);
  assert.equal(client.isolateId, 'isolates/ui');
});

it('reports JSON-RPC messages without serializing arbitrary data', () => {
  assert.equal(errorMessage({code: 105, message: 'Isolate must be runnable', data: {}}), 'Isolate must be runnable');
});

it('retries an unresponsive replacement socket before the discovery deadline', {timeout: 10000}, async () => {
  const warnings: string[] = [];
  const log = {...noopLog, warn: (msg: string) => warnings.push(msg)};
  socket = await connectSocket.call({log: log as never}, url, {});
  const client = socket;
  let attempts = 0;
  server.register('getVM', () => (++attempts === 1 ? new Promise(() => {}) : {isolates: [{id: 'isolates/ui'}]}));
  const ready = new Promise<void>((resolve) => client.once('open', resolve));
  for (const peer of server.wss.clients) {
    peer.terminate();
  }
  await ready;
  assert.equal(attempts, 2);
  assert.match(warnings.join(' '), /No reply to getVM within 3000 ms/);
});

it('checks the only isolate again on the next poll during first attach', async () => {
  let checks = 0;
  server.register('getVM', () => {
    vmRequests++;
    return {isolates: [{id: 'isolates/background'}]};
  });
  server.register('getIsolate', () => ({extensionRPCs: ++checks === 1 ? [] : ['ext.flutter.driver']}));
  socket = await connectSocket.call({log: noopLog}, url, {});
  assert.equal(checks, 2);
  assert.equal(vmRequests, 2);
});

it('backs off a secondary isolate only while the preferred isolate is present', async () => {
  server.register('getVM', () => {
    vmRequests++;
    const isolates = [{id: 'isolates/secondary'}];
    if (vmRequests < 3) {
      isolates.push({id: 'isolates/preferred'});
    }
    return {isolates};
  });
  server.register('getIsolate', ({isolateId}) => {
    isolateRequests.push(isolateId);
    return {extensionRPCs: vmRequests === 3 ? ['ext.flutter.driver'] : []};
  });
  socket = await connectSocket.call({log: noopLog}, url, {}, {preferredIsolateId: 'isolates/preferred'});
  assert.equal(socket.isolateId, 'isolates/secondary');
  assert.equal(vmRequests, 3);
  assert.deepEqual(isolateRequests, [
    'isolates/preferred',
    'isolates/secondary',
    'isolates/preferred',
    'isolates/secondary',
  ]);
});
