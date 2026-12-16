import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {isSimulatorUdid, type SimulatorTools, SimulatorBridge} from '../../lib/device/simulator.js';

const PROCESSES = [
  {pid: 53818, group: null, name: 'com.apple.homed'},
  {pid: 54137, group: 'UIKitApplication', name: 'io.appium.flutterTestApp'},
  {pid: 54200, group: 'UIKitApplication', name: 'io.appium.flutterTestApp.Extra'},
  {pid: 60000, group: 'UIKitApplication', name: 'io.appium.flutterTestApp'},
  {pid: 61000, group: null, name: 'io.appium.flutterTestApp'},
];

const tools = (calls: string[] = []): SimulatorTools => ({
  listProcesses: async (udid) => (calls.push(udid), PROCESSES),
});

describe('SimulatorBridge', () => {
  it('uses the loopback port as it is', async () => {
    const bridge = new SimulatorBridge({udid: 'SIM-1', tools: tools()});
    assert.equal(await bridge.forward(8283), 8283);
    await bridge.release();
    await bridge.release();
  });

  it('lists the running processes of an app by bundle id', async () => {
    const calls: string[] = [];
    const bridge = new SimulatorBridge({udid: 'SIM-1', tools: tools(calls)});
    assert.deepEqual(await bridge.appPids('io.appium.flutterTestApp'), [54137, 60000]);
    assert.deepEqual(calls, ['SIM-1']);
  });

  it('finds no process of an app that is not running', async () => {
    const bridge = new SimulatorBridge({udid: 'SIM-1', tools: tools()});
    assert.deepEqual(await bridge.appPids('io.appium.unknown'), []);
  });

  it('cannot start apps itself', () => {
    assert.equal('launch' in new SimulatorBridge({udid: 'SIM-1', tools: tools()}), false);
  });
});

describe('isSimulatorUdid', () => {
  it('knows the UUIDs of simulators', () => {
    assert.equal(isSimulatorUdid('3AA37E32-3EA0-434C-9519-25F45609582D'), true);
    assert.equal(isSimulatorUdid('3aa37e32-3ea0-434c-9519-25f45609582d'), true);
  });

  it('takes the other UDIDs for devices', () => {
    for (const udid of ['00008030-0000000000000000', 'a'.repeat(40), 'SIM-1', '']) {
      assert.equal(isSimulatorUdid(udid), false, udid);
    }
  });
});
