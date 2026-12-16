import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {deviceTools} from '../lib/platforms/ios-device.js';
import {IosSession} from '../lib/platforms/ios.js';
import {noopLog} from './server.js';

type StartDvt = NonNullable<Parameters<typeof deviceTools.launchApp>[4]>;

const fakeDvt = (launch: (options: unknown) => Promise<number>) => {
  let closed = 0;
  const start = (async () => ({
    processControl: {launch},
    dvtService: {close: async () => void closed++},
  })) as unknown as StartDvt;
  return {start, closed: () => closed};
};

describe('deviceTools.launchApp', () => {
  it('kills a running instance, starts the app and closes the connection', async () => {
    const options: unknown[] = [];
    const dvt = fakeDvt(async (o) => (options.push(o), 1));
    await deviceTools.launchApp('udid', 'com.example.app', ['--a'], {K: 'v'}, dvt.start);
    assert.deepEqual(options, [
      {
        bundleId: 'com.example.app',
        arguments: ['--a'],
        environment: {K: 'v'},
        killExisting: true,
        startSuspended: false,
      },
    ]);
    assert.equal(dvt.closed(), 1);
  });

  it('closes the connection when the launch fails', async () => {
    const dvt = fakeDvt(async () => {
      throw new Error('no such app');
    });
    await assert.rejects(deviceTools.launchApp('udid', 'x', [], {}, dvt.start), /no such app/);
    assert.equal(dvt.closed(), 1);
  });
});

describe('IosSession.launchApp', () => {
  it('fails with a hint about the RemoteXPC tunnel', async (t) => {
    t.mock.method(deviceTools, 'launchApp', async () => {
      throw new Error('no tunnel');
    });
    const session = new IosSession({} as never, {udid: 'udid'}, noopLog as never);
    await assert.rejects(session.launchApp('com.example.app'), /RemoteXPC tunnel.*no tunnel/s);
  });
});
