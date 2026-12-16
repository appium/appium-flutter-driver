import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {RealDeviceBridge} from '../../lib/device/real-device.js';
import {SimulatorBridge} from '../../lib/device/simulator.js';
import {IosPlatform} from '../../lib/platforms/ios.js';

const SIMULATOR = '3AA37E32-3EA0-434C-9519-25F45609582D';
const DEVICE = '00008030-0000000000000000';

describe('IosPlatform', () => {
  const attach = async (udid: string, extra: {resultCaps?: object; requestCaps?: object; hostDriver?: object} = {}) => {
    const platform = new IosPlatform({allocatePort: async () => 50000});
    const plan = await platform.plan({caps: {alwaysMatch: {}} as any, options: {platformOptions: {}} as any});
    return await plan.attach({
      resultCaps: {udid, ...extra.resultCaps},
      requestCaps: {alwaysMatch: {}, ...extra.requestCaps} as any,
      hostDriver: extra.hostDriver as any,
    });
  };

  it('chooses the bridge without loading any device library: neither coresim nor remotexpc is needed to decide', async () => {
    assert.ok((await attach(SIMULATOR)).bridge instanceof SimulatorBridge);
    assert.ok((await attach(DEVICE)).bridge instanceof RealDeviceBridge);
    assert.equal((await attach(DEVICE)).appIdCap, 'bundleId');
  });

  it('takes the answer of the host driver over the UDID', async () => {
    assert.ok((await attach(SIMULATOR, {hostDriver: {isRealDevice: () => true}})).bridge instanceof RealDeviceBridge);
    assert.ok((await attach(DEVICE, {hostDriver: {isRealDevice: () => false}})).bridge instanceof SimulatorBridge);
  });

  it('refuses a session without the UDID of the device', async () => {
    await assert.rejects(attach(''), /did not report the UDID/);
  });

  it('gives the device set of the simulator to the bridge, from the result or the request', async () => {
    const specs: unknown[] = [];
    const platform = new IosPlatform({
      allocatePort: async () => 1,
      createBridge: (spec) => (specs.push(spec), new SimulatorBridge({udid: spec.udid})),
    });
    const plan = await platform.plan({caps: {alwaysMatch: {}} as any, options: {platformOptions: {}} as any});
    const attachment = (resultCaps: object, requestCaps: object) => ({
      resultCaps: {udid: SIMULATOR, ...resultCaps},
      requestCaps: requestCaps as any,
    });
    await plan.attach(attachment({simulatorDevicesSetPath: '/sets/a'}, {alwaysMatch: {}}));
    await plan.attach(attachment({}, {alwaysMatch: {'appium:simulatorDevicesSetPath': '/sets/b'}}));
    await plan.attach(attachment({}, {alwaysMatch: {}}));
    assert.deepEqual(specs, [
      {udid: SIMULATOR, simulator: true, deviceSetPath: '/sets/a'},
      {udid: SIMULATOR, simulator: true, deviceSetPath: '/sets/b'},
      {udid: SIMULATOR, simulator: true},
    ]);
  });
});
