import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {isSimulator, type SimulatorTools, SimulatorBridge} from '../../lib/device/simulator.js';

const PROCESSES = [
  {pid: 53818, group: null, name: 'com.apple.homed'},
  {pid: 54137, group: 'UIKitApplication', name: 'io.appium.flutterTestApp'},
  {pid: 54200, group: 'UIKitApplication', name: 'io.appium.flutterTestApp.Extra'},
  {pid: 60000, group: 'UIKitApplication', name: 'io.appium.flutterTestApp'},
  {pid: 61000, group: null, name: 'io.appium.flutterTestApp'},
];

const tools = (calls: string[] = []): SimulatorTools => ({
  getDevices: async () => [{udid: 'SIM-1'}, {udid: 'SIM-2'}],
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

describe('isSimulator', () => {
  it('knows the simulators of this host', async () => {
    assert.equal(await isSimulator('SIM-2', tools()), true);
    assert.equal(await isSimulator('REAL-DEVICE-1', tools()), false);
  });

  it('fails when the simulator tools do', async () => {
    await assert.rejects(
      isSimulator('SIM-1', {
        getDevices: async () => {
          throw new Error('CoreSimulator unavailable');
        },
        listProcesses: async () => [],
      }),
      /CoreSimulator unavailable/,
    );
  });
});
