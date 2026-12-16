import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {browserTransport, vmTransport} from './server.js';

const socketDouble = () => {
  const calls: string[] = [];
  return {
    calls,
    isolateId: 'isolates/1',
    close: () => calls.push('close'),
    dispose: () => calls.push('dispose'),
    executeSocketCommand: async (command: unknown, timeout?: number) => ({
      isError: false,
      response: {command, timeout},
    }),
  };
};

describe('VmTransport', () => {
  it('fails clearly while there is no connection', async () => {
    const transport = vmTransport();
    await assert.rejects(transport.send({command: 'tap'}), /no connection to the Dart VM Service/);
    assert.throws(() => transport.isolateId, /no connection/);
  });

  it('sends the command with the reply timeout of the caller, and none for null', async () => {
    const transport = vmTransport(socketDouble());
    assert.deepEqual(await transport.send({command: 'tap'}, 50), {
      isError: false,
      response: {command: {command: 'tap'}, timeout: 50},
    });
    assert.equal((await transport.send({command: 'tap'}, null)).response.timeout, undefined);
  });

  it('disposes the previous connection when a new one is attached', () => {
    const previous = socketDouble();
    const next = socketDouble();
    const transport = vmTransport(previous);
    transport.attach(next as never);
    assert.deepEqual(previous.calls, ['dispose']);
    assert.equal(transport.socket, next);
  });

  it('closes a connection that is attached after dispose, and stays disposed', () => {
    const previous = socketDouble();
    const late = socketDouble();
    const transport = vmTransport(previous);
    transport.dispose();
    assert.throws(() => transport.attach(late as never), /stopped while connecting/);
    assert.deepEqual(previous.calls, ['dispose']);
    assert.deepEqual(late.calls, ['dispose']);
    assert.equal(transport.socket, null);
  });

  it('closes and forgets the connection on detach, and returns it', () => {
    const socket = socketDouble();
    const transport = vmTransport(socket);
    assert.equal(transport.detach(), socket);
    assert.deepEqual(socket.calls, ['close']);
    assert.equal(transport.socket, null);
    assert.equal(transport.detach(), null);
  });

  it('exposes itself as the VM service of the session', () => {
    const transport = vmTransport(socketDouble());
    assert.equal(transport.vm, transport);
  });
});

describe('ChromiumTransport', () => {
  it('has no VM service and hands the arguments to the browser unchanged', async () => {
    const clipboard: unknown[][] = [];
    const transport = browserTransport({
      clipboard: async (...args: unknown[]) => clipboard.push(args),
      execute: async (command: unknown, whilePending: unknown, timeout: unknown) => ({command, whilePending, timeout}),
    });
    assert.equal(transport.vm, null);
    await transport.clipboard('plaintext');
    await transport.clipboard('plaintext', 'YQ==');
    assert.deepEqual(clipboard, [['plaintext'], ['plaintext', 'YQ==']]);
    assert.deepEqual(await transport.send({command: 'tap'}, null), {
      command: {command: 'tap'},
      whilePending: undefined,
      timeout: null,
    });
  });
});
