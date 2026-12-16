import assert from 'node:assert/strict';
import {createServer, type Socket} from 'node:net';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {VmConnectError, VmConnectionClosedError, VmRequestTimeoutError, VmRpcError} from '../../lib/errors.js';
import {VmClient} from '../../lib/vm/client.js';
import {FakeVm, RpcError} from './fake-vm.js';

describe('VmClient', () => {
  let vm: FakeVm;
  let client: VmClient | undefined;

  const connect = async (options = {}) => (client = await VmClient.connect(vm.url, options));

  beforeEach(async () => {
    vm = await new FakeVm({pid: 11}).start();
  });
  afterEach(async () => {
    await client?.close();
    client = undefined;
    await vm.stop();
  });

  it('calls methods and returns the result', async () => {
    const c = await connect();
    assert.ok(c.isConnected);
    assert.equal((await c.call('getVM')).pid, 11);
    assert.deepEqual(vm.received('getVM')[0].params, {});
  });

  it('keeps concurrent requests apart', async () => {
    vm.on('echo', (params) => params.value);
    const c = await connect();
    const values = await Promise.all([1, 2, 3, 4].map((value) => c.call('echo', {value})));
    assert.deepEqual(values, [1, 2, 3, 4]);
  });

  it('rejects with VmRpcError on a JSON-RPC error', async () => {
    vm.on('boom', () => {
      throw new RpcError(-32001, 'boom');
    });
    const c = await connect();
    await assert.rejects(c.call('boom'), (err: VmRpcError) => err instanceof VmRpcError && err.code === -32001);
    assert.equal((await c.call('getVM')).pid, 11, 'the connection stays usable');
  });

  it('fails a request that gets no reply in time and ignores the late reply', async () => {
    vm.delay = 150;
    const c = await connect({requestTimeout: 40});
    await assert.rejects(c.call('getVM'), (err: VmRequestTimeoutError) => err instanceof VmRequestTimeoutError);
    assert.equal(await c.call('getVM', {}, 2000).then((r) => r.pid), 11, 'a per-call deadline applies');
  });

  it('fails pending requests when the connection drops', async () => {
    vm.delay = 500;
    const c = await connect();
    const pending = c.call('getVM');
    await new Promise((resolve) => setTimeout(resolve, 50));
    vm.drop();
    await assert.rejects(pending, VmConnectionClosedError);
    assert.equal(c.isConnected, false);
  });

  it('rejects calls on a closed connection', async () => {
    const c = await connect();
    await c.close();
    await assert.rejects(c.call('getVM'), VmConnectionClosedError);
  });

  it('notifies close listeners, also for a close made by this side', async () => {
    const c = await connect();
    let closed = 0;
    c.onClose(() => closed++);
    await c.close();
    await c.close();
    assert.equal(closed, 1);
  });

  it('can stop listening', async () => {
    const c = await connect();
    let closed = 0;
    c.onClose(() => closed++)();
    await c.close();
    assert.equal(closed, 0);
  });

  it('delivers notifications to event listeners', async () => {
    vm.on('streamListen', () => ({type: 'Success'}));
    const c = await connect();
    const events: unknown[] = [];
    c.onEvent((event) => events.push(event));
    vm.notify('streamNotify', {streamId: 'Extension'});
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(events, [{method: 'streamNotify', params: {streamId: 'Extension'}}]);
  });

  describe('connect', () => {
    it('reports a refused connection by host only', async () => {
      const port = vm.listeningPort;
      await vm.stop();
      const err = await VmClient.connect(`ws://127.0.0.1:${port}/secret=/ws`).catch((e: Error) => e);
      assert.ok(err instanceof VmConnectError);
      assert.match(err.message, new RegExp(`127.0.0.1:${port}.*ECONNREFUSED`));
      assert.doesNotMatch(err.message, /secret/);
    });

    it('reports a wrong path', async () => {
      const err = await VmClient.connect(`ws://127.0.0.1:${vm.listeningPort}/other/ws`).catch((e: Error) => e);
      assert.ok(err instanceof VmConnectError);
      assert.match(err.message, /Unexpected server response: 400/);
    });

    it('rejects an invalid URL', async () => {
      await assert.rejects(VmClient.connect('not a url'), /invalid URL/);
    });

    it('times out when the handshake does not finish', async () => {
      const sockets: Socket[] = [];
      const silent = createServer((socket) => sockets.push(socket));
      await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
      try {
        const {port} = silent.address() as {port: number};
        await assert.rejects(VmClient.connect(`ws://127.0.0.1:${port}/ws`, {connectTimeout: 100}), /timed out/);
      } finally {
        sockets.forEach((socket) => socket.destroy());
        silent.close();
      }
    });
  });
});
