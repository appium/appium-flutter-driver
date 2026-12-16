import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {isSimulator, SimulatorBridge} from '../../lib/device/simulator.js';

const LAUNCHCTL = `PID\tStatus\tLabel
-\t0\tcom.apple.progressd
53818\t0\tcom.apple.homed
54137\t0\tUIKitApplication:io.appium.flutterTestApp[22ca][rb-legacy]
54200\t0\tUIKitApplication:io.appium.flutterTestApp.Extra[1111][rb-legacy]
-\t0\tUIKitApplication:io.appium.stopped[0001][rb-legacy]
60000\t0\tUIKitApplication:io.appium.flutterTestApp[33cd][rb-legacy]
`;

describe('SimulatorBridge', () => {
  const bridge = (output = LAUNCHCTL, calls: string[][] = []) =>
    new SimulatorBridge({
      udid: 'SIM-1',
      simctl: async (args) => (calls.push(args), output),
    });

  it('uses the loopback port as it is', async () => {
    const b = bridge();
    assert.equal(await b.forward(8283), 8283);
    await b.release();
    await b.release();
  });

  it('lists the running processes of an app by bundle id', async () => {
    const calls: string[][] = [];
    assert.deepEqual(await bridge(LAUNCHCTL, calls).appPids('io.appium.flutterTestApp'), [54137, 60000]);
    assert.deepEqual(calls, [['spawn', 'SIM-1', 'launchctl', 'list']]);
  });

  it('finds no process of an app that is not running', async () => {
    const b = bridge();
    assert.deepEqual(await b.appPids('io.appium.stopped'), []);
    assert.deepEqual(await b.appPids('io.appium.unknown'), []);
    assert.deepEqual(await bridge('').appPids('io.appium.flutterTestApp'), []);
  });

  it('cannot start apps itself', () => {
    assert.equal('launch' in bridge(), false);
  });
});

describe('isSimulator', () => {
  const list = JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [{udid: 'SIM-1'}, {udid: 'SIM-2'}],
      'com.apple.CoreSimulator.SimRuntime.iOS-27-1': [],
    },
  });

  it('knows the simulators of this host', async () => {
    const calls: string[][] = [];
    const simctl = async (args: string[]) => (calls.push(args), list);
    assert.equal(await isSimulator('SIM-2', simctl), true);
    assert.equal(await isSimulator('00008030-001A', simctl), false);
    assert.deepEqual(calls[0], ['list', 'devices', '--json']);
  });

  it('fails when simctl does', async () => {
    await assert.rejects(
      isSimulator('SIM-1', async () => {
        throw new Error('xcrun missing');
      }),
      /xcrun missing/,
    );
  });
});
