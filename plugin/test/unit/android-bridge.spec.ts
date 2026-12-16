import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';

import {AndroidBridge, type AdbTools} from '../../lib/device/android.js';

/** adb with scripted behaviour; records the forwards that exist. */
class FakeAdb {
  readonly active = new Set<string>();
  readonly calls: string[] = [];
  /** Resolvers of `forwardPort` calls held back until released. */
  readonly held: Array<() => void> = [];
  hold = false;
  pids = [100];

  async forwardPort(local: string | number, device: string | number): Promise<void> {
    this.calls.push(`forward ${local}->${device}`);
    if (this.hold) {
      await new Promise<void>((resolve) => this.held.push(resolve));
    }
    this.active.add(`${local}->${device}`);
  }

  async removePortForward(local: string | number): Promise<void> {
    this.calls.push(`remove ${local}`);
    for (const entry of this.active) {
      if (entry.startsWith(`${local}->`)) {
        this.active.delete(entry);
      }
    }
  }

  async listAppProcessIds(): Promise<number[]> {
    return this.pids;
  }

  async resolveLaunchableActivity(pkg: string): Promise<string> {
    return `${pkg}/.MainActivity`;
  }

  async startApp(options: object): Promise<string> {
    this.calls.push(`start ${JSON.stringify(options)}`);
    return '';
  }
}

describe('AndroidBridge', () => {
  let adb: FakeAdb;
  let next: number;
  let bridge: AndroidBridge;

  beforeEach(() => {
    adb = new FakeAdb();
    next = 5000;
    bridge = new AndroidBridge({
      allocatePort: async () => next++,
      createAdb: async () => adb as unknown as AdbTools,
    });
  });

  it('forwards a device port to a local one and reports the app processes', async () => {
    assert.equal(await bridge.forward(8283), 5000);
    assert.deepEqual([...adb.active], ['5000->8283']);
    assert.deepEqual(await bridge.appPids('io.example.app'), [100]);
  });

  it('launches the app through its launcher activity with the arguments', async () => {
    await bridge.launch('io.example.app', '--ei vm-service-port 8283');
    assert.deepEqual(adb.calls, [
      `start ${JSON.stringify({
        pkg: 'io.example.app',
        activity: 'io.example.app/.MainActivity',
        waitActivity: '*',
        stopApp: false,
        optionalIntentArguments: '--ei vm-service-port 8283',
      })}`,
    ]);
  });

  it('issues the same forward again with the same local port', async () => {
    assert.equal(await bridge.forward(8283), 5000);
    adb.active.clear();
    assert.equal(await bridge.forward(8283), 5000);
    assert.deepEqual([...adb.active], ['5000->8283'], 'the lost forward is back');
  });

  it('removes its forwards on release, also when one removal fails', async () => {
    await bridge.forward(8283);
    await bridge.forward(8284);
    const remove = adb.removePortForward.bind(adb);
    adb.removePortForward = async (port) => {
      await remove(port);
      if (port === 5000) {
        throw new Error('device gone');
      }
    };
    await bridge.release();
    assert.deepEqual(
      adb.calls.filter((c) => c.startsWith('remove')),
      ['remove 5000', 'remove 5001'],
    );
    await bridge.release();
  });

  it('runs forwards one at a time', async () => {
    adb.hold = true;
    const first = bridge.forward(8283);
    const second = bridge.forward(8283);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(adb.held.length, 1, 'the second forward waits for the first');
    adb.held.shift()?.();
    assert.equal(await first, 5000);
    await new Promise((resolve) => setTimeout(resolve, 20));
    adb.held.shift()?.();
    assert.equal(await second, 5000);
    assert.equal(next, 5001, 'one local port for one device port');
  });

  it('removes a forward that finishes after the bridge was released', async () => {
    adb.hold = true;
    const late = bridge.forward(8283);
    const outcome = assert.rejects(late, /released/);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await bridge.release();
    adb.held.shift()?.();
    await outcome;
    assert.deepEqual([...adb.active], [], 'no forward is left behind');
  });

  it('refuses forwards after release', async () => {
    await bridge.release();
    await assert.rejects(bridge.forward(8283), /released/);
    assert.deepEqual(adb.calls, []);
  });
});
