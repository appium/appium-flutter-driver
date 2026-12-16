import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {RealDeviceBridge, type RealDeviceTools} from '../../lib/device/real-device.js';

/** Device operations that record what was asked. */
class FakeTools implements RealDeviceTools {
  readonly forwards: Array<[string, number, number]> = [];
  readonly stopped: number[] = [];
  tunnel = true;
  tunnelChecks = 0;
  processes = [
    {pid: 10, bundleIdentifier: 'com.apple.mobilesafari'},
    {pid: 4713, bundleIdentifier: 'io.example.App'},
    {pid: 4800},
    {
      pid: 4900,
      bundleIdentifier: 'io.example.App.Other',
      path: '/var/containers/Bundle/Application/B/Other.app/Runner',
    },
    // Started by a debugger or tool: no bundle id, only the path (without `/private`)
    {pid: 4950, path: '/var/containers/Bundle/Application/A/io.example.App.app/Runner'},
  ];
  apps = [
    {bundleId: 'io.example.App', path: '/private/var/containers/Bundle/Application/A/io.example.App.app'},
    {bundleId: 'io.example.App.Other', path: '/private/var/containers/Bundle/Application/B/Other.app'},
  ];
  /** Resolves when set, to hold a forward back. */
  hold?: Promise<void>;

  async forwardPort(udid: string, localPort: number, devicePort: number) {
    this.forwards.push([udid, localPort, devicePort]);
    await this.hold;
    return {stop: async () => void this.stopped.push(localPort)};
  }

  async hasTunnel(): Promise<boolean> {
    this.tunnelChecks++;
    return this.tunnel;
  }

  async listProcesses() {
    return {processes: this.processes, apps: this.apps};
  }

  closed = 0;
  async close() {
    this.closed++;
  }
}

describe('RealDeviceBridge', () => {
  const make = (tools = new FakeTools()) => {
    let next = 50000;
    const bridge = new RealDeviceBridge({udid: 'UDID', allocatePort: async () => next++, tools});
    return {bridge, tools};
  };

  it('forwards a local port to the device port, once per device port', async () => {
    const {bridge, tools} = make();
    assert.equal(await bridge.forward(48200), 50000);
    assert.equal(await bridge.forward(48200), 50000, 'the forward serves every connection');
    assert.equal(await bridge.forward(48201), 50001);
    assert.deepEqual(tools.forwards, [
      ['UDID', 50000, 48200],
      ['UDID', 50001, 48201],
    ]);
  });

  it('does not start a forward twice when asked at the same time', async () => {
    const {bridge, tools} = make();
    const ports = await Promise.all([bridge.forward(48200), bridge.forward(48200)]);
    assert.deepEqual(ports, [50000, 50000]);
    assert.equal(tools.forwards.length, 1);
  });

  it('lists the processes of the app by bundle id or by the folder of its bundle', async () => {
    const {bridge} = make();
    assert.deepEqual(await bridge.appPids('io.example.App'), [4713, 4950]);
    assert.deepEqual(await bridge.appPids('io.example.App.Other'), [4900]);
    assert.deepEqual(await bridge.appPids('io.example.Missing'), []);
  });

  it('has no answer without a tunnel', async () => {
    const tools = new FakeTools();
    tools.tunnel = false;
    const {bridge} = make(tools);
    assert.equal(await bridge.appPids('io.example.App'), undefined);
    assert.equal(await bridge.appPids('io.example.App'), undefined);
    assert.equal(tools.tunnelChecks, 1, 'the missing tunnel is not looked for again in the session');
  });

  it('stops the forwards on release, also more than once, and refuses new ones', async () => {
    const {bridge, tools} = make();
    await bridge.forward(48200);
    await bridge.forward(48201);
    await bridge.release();
    await bridge.release();
    assert.deepEqual(tools.stopped, [50000, 50001]);
    assert.equal(tools.closed, 1, 'what the tools keep open is closed once');
    await assert.rejects(bridge.forward(48200), /released/);
  });

  it('stops a forward that finishes starting after the release', async () => {
    const tools = new FakeTools();
    let go!: () => void;
    tools.hold = new Promise((resolve) => (go = resolve));
    const {bridge} = make(tools);
    const pending = bridge.forward(48200);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await bridge.release();
    go();
    await assert.rejects(pending, /released/);
    assert.deepEqual(tools.stopped, [50000]);
  });
});
