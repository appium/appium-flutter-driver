import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {DriverExtensionNotFoundError, VmConnectionClosedError} from '../../lib/errors.js';
import {VmClient} from '../../lib/vm/client.js';
import {getVm, normalizeIsolateId, selectDriverIsolate} from '../../lib/vm/isolates.js';
import {FakeVm, RpcError} from './fake-vm.js';

describe('isolates', () => {
  let vm: FakeVm;
  let client: VmClient;

  const start = async (options = {}) => {
    vm = await new FakeVm(options).start();
    client = await VmClient.connect(vm.url);
  };

  afterEach(async () => {
    await client?.close();
    await vm?.stop();
  });

  it('normalizes bare numbers to isolate ids', () => {
    assert.equal(normalizeIsolateId(123), 'isolates/123');
    assert.equal(normalizeIsolateId('456'), 'isolates/456');
    assert.equal(normalizeIsolateId('isolates/789'), 'isolates/789');
  });

  describe('selectDriverIsolate', () => {
    beforeEach(async () => {
      await start({pid: 5, isolates: ['isolates/1', 'isolates/2', 'isolates/3'], noDriver: ['isolates/1']});
    });

    it('reads the VM info', async () => {
      assert.equal((await getVm(client)).pid, 5);
    });

    it('picks the first isolate that has the extension', async () => {
      assert.equal(await selectDriverIsolate(client), 'isolates/2');
    });

    it('uses the VM info it is given instead of asking again', async () => {
      const vmInfo = await getVm(client);
      vm.requests.length = 0;
      assert.equal(await selectDriverIsolate(client, {vm: vmInfo}), 'isolates/2');
      assert.deepEqual(
        vm.requests.map((r) => r.method),
        ['getIsolate', 'getIsolate'],
      );
    });

    it('prefers the previous isolate while it still has the extension', async () => {
      assert.equal(await selectDriverIsolate(client, {preferred: 'isolates/3'}), 'isolates/3');
      assert.equal(await selectDriverIsolate(client, {preferred: 3}), 'isolates/3');
    });

    it('falls back to another isolate when the preferred one is gone or has no extension', async () => {
      assert.equal(await selectDriverIsolate(client, {preferred: 'isolates/9'}), 'isolates/2');
      assert.equal(await selectDriverIsolate(client, {preferred: 'isolates/1'}), 'isolates/2');
    });

    it('uses a required isolate that has the extension', async () => {
      assert.equal(await selectDriverIsolate(client, {required: 3}), 'isolates/3');
    });

    it('fails for a required isolate without the extension, without falling back', async () => {
      await assert.rejects(
        selectDriverIsolate(client, {required: 'isolates/1'}),
        (err: Error) => err instanceof DriverExtensionNotFoundError && /isolates\/1/.test(err.message),
      );
    });
  });

  it('skips an isolate that answers with an error', async () => {
    await start({isolates: ['isolates/1', 'isolates/2']});
    vm.on('getIsolate', (params) => {
      if (params.isolateId === 'isolates/1') {
        throw new RpcError(-32000, 'Isolate is not runnable');
      }
      return {type: 'Isolate', id: params.isolateId, extensionRPCs: ['ext.flutter.driver']};
    });
    assert.equal(await selectDriverIsolate(client), 'isolates/2');
  });

  it('does not hide a lost connection while searching', async () => {
    await start({isolates: ['isolates/1', 'isolates/2']});
    vm.on('getIsolate', () => {
      vm.drop();
      return new Promise(() => {});
    });
    await assert.rejects(selectDriverIsolate(client), VmConnectionClosedError);
  });

  it('fails when no isolate has the extension', async () => {
    await start({isolates: ['isolates/1'], noDriver: ['isolates/1']});
    await assert.rejects(selectDriverIsolate(client), DriverExtensionNotFoundError);
  });

  it('fails when the VM lists no isolates', async () => {
    await start({isolates: []});
    await assert.rejects(selectDriverIsolate(client), DriverExtensionNotFoundError);
  });
});
