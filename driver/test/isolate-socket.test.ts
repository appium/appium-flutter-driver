import assert from 'node:assert/strict';
import {after, before, it} from 'node:test';

import {execute} from '../lib/commands/execute.js';
import {executeElementCommand} from '../lib/commands/flutter-driver.js';
import {IsolateSocket} from '../lib/vm/isolate_socket.js';
import {connectSocket} from '../lib/vm/observatory.js';
import {asHost, FakeVmService, noopLog, tcpPort, vmTransport} from './server.js';

const sockets: IsolateSocket[] = [];
let server: FakeVmService;
let url: string;

// A fake Dart VM service that drops the connection while a Flutter Driver command is pending,
// like an app that crashes or relaunches in the middle of `waitForAbsent`.
before(async () => {
  server = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.on('listening', resolve));
  url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));
  // Drop the caller's connection during the initial VM lookup. By default the client would
  // reconnect the dropped socket after 1 s.
  server.register('getVM', (_params, caller) => {
    caller.terminate();
    return new Promise(() => {});
  });
  server.register('ext.flutter.driver', () => {
    for (const client of server.wss.clients) {
      client.terminate();
    }
    return new Promise(() => {});
  });
});

after(async () => {
  for (const socket of sockets) {
    socket.dispose();
  }
  // Drop any connection that is still open so that closing the server cannot hang.
  for (const client of server.wss.clients) {
    client.terminate();
  }
  await server.close();
});

// Keep this test first: it counts the connections to the server, and the sockets of later tests
// reconnect to this server.
it('fails to connect instead of hanging when the Dart VM connection closes during getVM', {timeout: 5000}, async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const errors: string[] = [];
  const driver = {log: {...noopLog, error: (message: string) => errors.push(message)}};
  try {
    await assert.rejects(connectSocket.call(driver, url, {}), /Cannot connect to the Dart VM Service URL/);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.deepEqual(unhandled, []);
  assert.match(errors.join('\n'), /Cannot set up the connection to .+: The Dart VM connection was closed/);
  // The abandoned socket must not reconnect. Wait longer than the reconnect
  // interval of the client (1 s) and check that the server sees no new connection.
  let reconnects = 0;
  const onConnection = () => reconnects++;
  server.on('connection', onConnection);
  try {
    await new Promise((resolve) => setTimeout(resolve, 2000));
  } finally {
    server.off('connection', onConnection);
  }
  assert.equal(reconnects, 0);
});

it('rejects a pending command when the Dart VM connection closes', {timeout: 5000}, async () => {
  const socket = new IsolateSocket(url);
  sockets.push(socket);
  await new Promise((resolve) => socket.once('open', resolve));

  await assert.rejects(
    socket.executeSocketCommand({command: 'waitForAbsent'}),
    /connection was closed.*WebSocket close 1006/,
  );
});

it('fails an element command instead of hanging when the Dart VM connection closes', {timeout: 5000}, async () => {
  const logged: string[] = [];
  const driver = {
    _transport: vmTransport(),
    log: {...noopLog, errorWithException: (err: Error) => (logged.push(err.message), err)},
  };
  driver._transport.socket = await connectSocket.call(driver, url, {isolateId: 'isolates/1'});
  assert.ok(driver._transport.socket);
  sockets.push(driver._transport.socket);
  const finder = Buffer.from(
    JSON.stringify({finderType: 'ByValueKey', keyValueString: 'my_key', keyValueType: 'String'}),
  ).toString('base64url');

  await assert.rejects(
    executeElementCommand.call(asHost(driver), 'waitForAbsent', finder),
    /The Dart VM connection was closed before it replied/,
  );
  assert.deepEqual(logged, []);
});

it('fails a command that calls the socket directly when the Dart VM connection closes', {timeout: 5000}, async () => {
  const logged: string[] = [];
  const driver = {
    _transport: vmTransport(),
    log: {...noopLog, errorWithException: (err: Error) => (logged.push(err.message), err)},
  };
  driver._transport.socket = await connectSocket.call(driver, url, {isolateId: 'isolates/1'});
  assert.ok(driver._transport.socket);
  sockets.push(driver._transport.socket);

  // enterText returns the socket result as is, without the checks of executeElementCommand.
  driver._transport.socket!.emit('error', {
    error: Object.assign(new Error('private authentication path'), {code: 'ECONNRESET'}),
  });
  await assert.rejects(
    execute.call(asHost(driver), 'flutter:enterText', ['hello']),
    /The Dart VM connection was closed before it replied/,
  );
  // A command sent after the drop fails too, instead of resolving with undefined.
  await assert.rejects(execute.call(asHost(driver), 'flutter:enterText', ['hello']), {
    message: 'The Dart VM connection is closed (ECONNRESET, WebSocket close 1006)',
  });
  assert.deepEqual(logged, []);
});

it('keeps the transport error code of a connection that ws drops itself', {timeout: 5000}, async () => {
  const vm = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => vm.on('listening', resolve));
  // A text frame that is not UTF-8: ws fails the connection with WS_ERR_INVALID_UTF8
  vm.register('getVM', (_params, caller) => {
    caller.send(Buffer.from([0xff]), {binary: false});
    return new Promise(() => {});
  });
  const socket = new IsolateSocket(`ws://127.0.0.1:${tcpPort(vm.wss)}/ws`);
  try {
    await new Promise((resolve) => socket.once('open', resolve));
    await assert.rejects(socket.getVM(), /connection was closed/);
    assert.match(socket.disconnectDetails, /WS_ERR_INVALID_UTF8, WebSocket close \d+/);
  } finally {
    socket.dispose();
    await vm.close();
  }
});

it('keeps the cause of a drop when the reconnects fail', {timeout: 5000}, async () => {
  const vm = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => vm.on('listening', resolve));
  vm.register('getVM', (_params, caller) => {
    caller.close(1001);
    return new Promise(() => {});
  });
  const socket = new IsolateSocket(`ws://127.0.0.1:${tcpPort(vm.wss)}/ws`);
  const closes: number[] = [];
  socket.on('close', (code: number) => closes.push(code));
  try {
    await new Promise((resolve) => socket.once('open', resolve));
    await assert.rejects(socket.getVM(), /connection was closed/);
    // The server is gone before the first reconnect (1 s) and the following ones fail
    await vm.close();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.deepEqual(closes, [1001]);
    assert.equal(socket.disconnectDetails, ' (WebSocket close 1001)');
  } finally {
    socket.dispose();
    await vm.close();
  }
});

it('ignores frames that are not replies', {timeout: 5000}, async () => {
  const vm = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => vm.on('listening', resolve));
  vm.register('getVM', (_params, caller) => {
    for (const frame of ['null', '7', '"text"', '[]', '{"method":"streamNotify"}', 'not json']) {
      caller.send(frame);
    }
    return {isolates: []};
  });
  const socket = new IsolateSocket(`ws://127.0.0.1:${tcpPort(vm.wss)}/ws`);
  try {
    await new Promise((resolve) => socket.once('open', resolve));
    assert.deepEqual(await socket.getVM(), {isolates: []});
  } finally {
    socket.dispose();
    await vm.close();
  }
});

it('warns when an open listener throws without an external error listener', {timeout: 5000}, async (t) => {
  const warning = Promise.withResolvers<string>();
  t.mock.method(process, 'emitWarning', (message: string) => warning.resolve(message));
  const socket = new IsolateSocket(url);
  try {
    socket.once('open', () => {
      throw new Error('listener failed');
    });
    assert.match(await warning.promise, /open listener failed: Error: listener failed/);
  } finally {
    socket.dispose();
  }
});

it('clears recovery on close even while the old discovery is unwinding', {timeout: 6000}, async () => {
  const vm = new FakeVmService({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => vm.once('listening', resolve));
  const socket = new IsolateSocket(`ws://127.0.0.1:${tcpPort(vm.wss)}/ws`);
  const started = Promise.withResolvers<void>();
  const delayed = Promise.withResolvers<string>();
  try {
    await new Promise<void>((resolve) => socket.once('open', resolve));
    socket.onReconnect = () => {
      started.resolve();
      return delayed.promise;
    };
    for (const peer of vm.wss.clients) {
      peer.terminate();
    }
    await started.promise;
    await vm.close();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await assert.rejects(socket.getVM(), /connection is closed/);
  } finally {
    socket.dispose();
    delayed.resolve('isolates/obsolete');
    await vm.close();
  }
});
