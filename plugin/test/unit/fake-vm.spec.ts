import assert from 'node:assert/strict';
import {once} from 'node:events';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {WebSocket} from 'ws';

import {FakeVm, RpcError} from './fake-vm.js';

describe('FakeVm', () => {
  let vm: FakeVm;
  let socket: WebSocket;
  let nextId = 0;

  const call = async (method: string, params: Record<string, unknown> = {}): Promise<any> => {
    const id = ++nextId;
    socket.send(JSON.stringify({jsonrpc: '2.0', id, method, params}));
    for (;;) {
      const [raw] = await once(socket, 'message');
      const reply = JSON.parse(raw.toString());
      if (reply.id === id) {
        return reply;
      }
    }
  };

  beforeEach(async () => {
    vm = await new FakeVm({pid: 7, isolates: ['isolates/1', 'isolates/2'], noDriver: ['isolates/2']}).start();
    socket = new WebSocket(vm.url);
    await once(socket, 'open');
  });
  afterEach(async () => {
    socket.terminate();
    await vm.stop();
  });

  it('answers the VM service basics', async () => {
    const {result: info} = await call('getVM');
    assert.equal(info.pid, 7);
    assert.deepEqual(
      info.isolates.map((i: {id: string}) => i.id),
      ['isolates/1', 'isolates/2'],
    );
    assert.deepEqual((await call('getIsolate', {isolateId: 'isolates/1'})).result.extensionRPCs, [
      'ext.flutter.driver',
    ]);
    assert.deepEqual((await call('getIsolate', {isolateId: 'isolates/2'})).result.extensionRPCs, []);
    assert.equal((await call('streamListen', {streamId: 'Extension'})).result.type, 'Success');
  });

  it('rejects unknown methods like the real service', async () => {
    assert.equal((await call('nope')).error.code, -32601);
  });

  it('answers scripted driver commands and records requests', async () => {
    vm.onDriver('get_text', (params) => ({isError: false, response: {text: `text of ${params.finderType}`}}));
    const {result} = await call('ext.flutter.driver', {command: 'get_text', finderType: 'ByValueKey'});
    assert.deepEqual(result, {isError: false, response: {text: 'text of ByValueKey'}});
    assert.equal(vm.received('ext.flutter.driver').length, 1);
  });

  it('maps thrown RpcError to a JSON-RPC error', async () => {
    vm.on('getVM', () => {
      throw new RpcError(-32001, 'boom');
    });
    assert.deepEqual((await call('getVM')).error, {code: -32001, message: 'boom'});
  });

  it('stops while a client is connected', async () => {
    const closed = once(socket, 'close');
    await vm.stop();
    await closed;
  });

  it('answers a malformed frame with a parse error', async () => {
    const reply = once(socket, 'message');
    socket.send('not json');
    assert.equal(JSON.parse((await reply)[0].toString()).error.code, -32700);
  });

  it('holds replies back by the configured delay', async () => {
    vm.delay = 80;
    const started = Date.now();
    await call('getVM');
    assert.ok(Date.now() - started >= 70);
  });

  it('drops connections and serves a restarted app on the same port', async () => {
    const closed = once(socket, 'close');
    vm.restart(8, ['isolates/9']);
    await closed;
    socket = new WebSocket(vm.url);
    await once(socket, 'open');
    const {result} = await call('getVM');
    assert.equal(result.pid, 8);
    assert.equal(result.isolates[0].id, 'isolates/9');
  });
});
