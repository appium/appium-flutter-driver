import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import type {Platform} from '../../lib/platforms/platform.js';
import {FlutterPlugin} from '../../lib/plugin.js';
import {FakeBridge} from './fake-bridge.js';
import {FakeVm} from './fake-vm.js';
import {TestPlugin} from './test-plugin.js';

describe('FlutterPlugin', () => {
  let vm: FakeVm;
  let bridge: FakeBridge;
  let plugin: TestPlugin;
  let seen: any[];
  let hostContexts: string[];
  let deleted: string[];

  const driver: any = {
    setContext: async (name: string) => void hostContexts.push(name),
    deleteSession: async (id: string) => void deleted.push(id),
  };
  const result = (caps: Record<string, unknown> = {udid: 'emulator-5554', appPackage: 'io.example.app'}) => ({
    protocol: 'W3C',
    value: ['sid', caps, 'W3C'],
  });
  // Mimics Appium: next() runs the driver's createSession with the same (possibly patched in place) caps object
  const create = (caps: any, reply: () => unknown = result) =>
    plugin.createSession(async () => (seen.push(structuredClone(caps)), reply()), driver, caps);
  const android = (flutter: unknown = {connectTimeout: 300}, extra: Record<string, unknown> = {}) => ({
    alwaysMatch: {platformName: 'Android', 'appium:flutter': flutter, ...extra},
  });
  const noNext = async () => {
    throw new Error('next() must not be called');
  };

  beforeEach(async () => {
    vm = await new FakeVm({pid: 321}).start();
    bridge = new FakeBridge(vm);
    plugin = new TestPlugin('flutter', bridge);
    seen = [];
    hostContexts = [];
    deleted = [];
  });
  afterEach(async () => {
    await plugin.deleteSession(async () => null);
    await vm.stop();
  });

  it('is transparent without the capability', async () => {
    const caps = {alwaysMatch: {platformName: 'Android'}};
    assert.equal(await plugin.createSession(async () => 'native', driver, caps as any), 'native');
    assert.equal(plugin._options, undefined);
    assert.deepEqual(caps, {alwaysMatch: {platformName: 'Android'}});
    assert.deepEqual(await plugin.getContexts(async () => ['NATIVE_APP']), ['NATIVE_APP']);
    assert.equal(await plugin.getCurrentContext(async () => 'NATIVE_APP'), 'NATIVE_APP');
    await assert.rejects(plugin.setContext(noNext, driver, 'FLUTTER'), /only available/);
    assert.equal(await plugin.setContext(async () => 'native', driver, 'WEBVIEW_1'), 'native');
  });

  it('rejects other platforms without calling the driver', async () => {
    for (const platformName of ['Fake', undefined]) {
      await assert.rejects(
        create({alwaysMatch: {platformName, 'appium:flutter': true}}),
        /supports Android and iOS sessions only/,
      );
    }
    assert.deepEqual(seen, []);
  });

  it('works with any platform that implements the interface', async () => {
    const calls: unknown[][] = [];
    const tv: Platform = {
      label: 'TV',
      matches: (name) => name === 'tvos',
      plan: async () => ({
        pinVmServicePort: (caps, _source, port) => ({
          ...caps,
          alwaysMatch: {...(caps as any).alwaysMatch, pinned: port},
        }),
        attach: async () => ({
          bridge,
          appIdCap: 'tvApp',
          scripts: {focus: async ({args, appId}) => (calls.push([args, appId]), 'served')},
        }),
      }),
    };
    class TvPlugin extends FlutterPlugin {
      protected override async allocatePort() {
        return 48100;
      }
      protected override platforms() {
        return [tv];
      }
    }
    const tvPlugin = new TvPlugin('flutter');
    const caps = {alwaysMatch: {platformName: 'tvOS', 'appium:flutter': {connectTimeout: 300}}};
    await tvPlugin.createSession(
      async () => (seen.push(structuredClone(caps)), result({udid: 'x', tvApp: 'io.tv.app'})),
      driver,
      caps as any,
    );
    assert.equal(seen[0].alwaysMatch.pinned, 48100);
    assert.equal(await tvPlugin.execute(noNext, driver, 'mobile: focus', [1]), 'served');
    assert.equal(await tvPlugin.execute(async () => 'host', driver, 'mobile: other', []), 'host');
    assert.deepEqual(calls, [[[1], 'io.tv.app']]);
    await tvPlugin.deleteSession(async () => null);
  });

  describe('on iOS', () => {
    const ios = (flutter: unknown = {connectTimeout: 300}, extra: Record<string, unknown> = {}) => ({
      alwaysMatch: {platformName: 'iOS', 'appium:flutter': flutter, ...extra},
    });
    const iosResult =
      (extra: Record<string, unknown> = {}) =>
      () =>
        result({udid: 'SIM-1', bundleId: 'io.example.App', ...extra});

    it('pins the VM service port in the process arguments and connects through the loopback bridge', async () => {
      await create(
        ios({connectTimeout: 300}, {'appium:processArguments': {args: ['--foo'], env: {A: '1'}}}),
        iosResult(),
      );
      assert.deepEqual(seen[0].alwaysMatch['appium:processArguments'], {
        args: ['--vm-service-port=48000', '--disable-service-auth-codes', '--foo'],
        env: {A: '1'},
      });
      assert.equal('appium:optionalIntentArguments' in seen[0].alwaysMatch, false);
      assert.deepEqual(plugin.bridgeSpecs, [{platform: 'ios', udid: 'SIM-1', simulator: true}]);
      assert.deepEqual(bridge.forwards, [48000]);
      assert.deepEqual(bridge.pidQueries, ['io.example.App']);
      assert.equal(plugin._appId(), 'io.example.App');
    });

    it('takes the app id from the host driver when its result does not carry it (`appium:app` is a path)', async () => {
      const umbrella: any = {
        ...driver,
        driverForSession: (id: string) => (id === 'sid' ? {opts: {bundleId: 'io.host.App'}} : null),
      };
      await plugin.createSession(
        async () => ({protocol: 'W3C', value: ['sid', {udid: 'SIM-1'}, 'W3C']}),
        umbrella,
        ios() as any,
      );
      assert.deepEqual(bridge.pidQueries, ['io.host.App']);
    });

    it('rejects the options of other platforms, without calling the driver', async () => {
      await assert.rejects(create(ios({connectTimeout: 300, adbPort: 5038}), iosResult()), /Unknown.*adbPort/);
      assert.deepEqual(seen, []);
    });

    it('ignores the adb capabilities', async () => {
      await create(ios({connectTimeout: 300}, {'appium:remoteAdbHost': 'adb.example.com'}), iosResult());
      assert.deepEqual(plugin.bridgeSpecs, [{platform: 'ios', udid: 'SIM-1', simulator: true}]);
    });

    it('leaves the process arguments alone when attaching to a VM service URL', async () => {
      await create(ios({connectTimeout: 300, vmServiceUrl: vm.url}), iosResult());
      assert.equal('appium:processArguments' in seen[0].alwaysMatch, false);
    });

    it('serves a real device through its own bridge, with the same pinned flags', async () => {
      plugin.simulator = false;
      await create(ios(), iosResult());
      assert.deepEqual(plugin.bridgeSpecs, [{platform: 'ios', udid: 'SIM-1', simulator: false}]);
      assert.deepEqual(seen[0].alwaysMatch['appium:processArguments'], {
        args: ['--vm-service-port=48000', '--disable-service-auth-codes'],
      });
    });

    it('takes the answer of the host driver over the shape of the UDID', async () => {
      const host = (real: unknown) => ({
        ...driver,
        driverForSession: () => ({isRealDevice: () => real, opts: {bundleId: 'io.example.App'}}),
      });
      const attach = async (real: unknown) => {
        plugin.bridgeSpecs.length = 0;
        await plugin.createSession(
          async () => ({protocol: 'W3C', value: ['sid', {udid: 'SIM-1'}, 'W3C']}),
          host(real) as any,
          ios() as any,
        );
        await plugin.deleteSession(async () => null);
        return plugin.bridgeSpecs[0].simulator;
      };
      plugin.simulator = true; // what the shape of the UDID says
      assert.equal(await attach(true), false, 'a real device, whatever the UDID looks like');
      plugin.simulator = false;
      assert.equal(await attach(false), true, 'a simulator, whatever the UDID looks like');
      assert.equal(await attach(undefined), false, 'no answer: the shape decides');
      assert.equal(await attach('yes'), false, 'not a boolean: the shape decides');
    });

    it('ends the host session when the driver does not report the device', async () => {
      await assert.rejects(
        create(ios(), () => result({bundleId: 'io.example.App'})),
        {
          name: 'SessionNotCreatedError',
          message: /did not report the UDID/,
        },
      );
      assert.deepEqual(deleted, ['sid']);
      assert.equal(plugin._session, undefined);
      assert.deepEqual(bridge.forwards, []);
    });
  });

  it('pins the VM service port in the capabilities the driver sees', async () => {
    await create(android({connectTimeout: 300}, {'appium:optionalIntentArguments': '--es mode test'}));
    const forwarded = seen[0].alwaysMatch;
    assert.equal('appium:flutter' in forwarded, false);
    assert.equal(
      forwarded['appium:optionalIntentArguments'],
      '--ei vm-service-port 48000 --ez disable-service-auth-codes true --es mode test',
    );
  });

  it('uses the requested VM service port', async () => {
    await create(android({connectTimeout: 300, vmServicePort: 8284}));
    assert.match(seen[0].alwaysMatch['appium:optionalIntentArguments'], /vm-service-port 8284 /);
    assert.deepEqual(plugin.ports, [48000, 48001], 'no port was allocated');
    assert.deepEqual(bridge.forwards, [8284]);
  });

  it('does not touch the launch arguments when attaching to a VM service URL', async () => {
    await create(android({connectTimeout: 300, vmServiceUrl: vm.url}));
    assert.equal('appium:optionalIntentArguments' in seen[0].alwaysMatch, false);
    assert.deepEqual(bridge.forwards, []);
    assert.equal(plugin._session?.isConnected, true);
  });

  it('does not keep the session when the driver fails', async () => {
    const failure = {error: new Error('no device')};
    assert.equal(await create(android(), () => failure), failure);
    assert.equal(plugin._session, undefined);
    assert.equal(plugin._options, undefined);
  });

  it('connects while creating the session and starts in the FLUTTER context', async () => {
    await create(android());
    assert.deepEqual(
      plugin.bridgeSpecs,
      [{platform: 'android', udid: 'emulator-5554'}].map((s) => ({...s, adbPort: undefined, remoteAdbHost: undefined})),
    );
    assert.deepEqual(bridge.forwards, [48000]);
    assert.deepEqual(bridge.pidQueries, ['io.example.app']);
    assert.equal(plugin._session?.isConnected, true);
    assert.equal(await plugin.getCurrentContext(noNext), 'FLUTTER');
    assert.deepEqual(await plugin.getContexts(async () => ['NATIVE_APP']), ['NATIVE_APP', 'FLUTTER']);
  });

  it('uses the adb server of the request when the options do not name one', async () => {
    const extra = {'appium:adbPort': 5038, 'appium:remoteAdbHost': 'adb.example.com'};
    await create(android({connectTimeout: 300, vmServiceUrl: vm.url}, extra));
    assert.equal(plugin.bridgeSpecs[0].adbPort, 5038);
    assert.equal(plugin.bridgeSpecs[0].remoteAdbHost, 'adb.example.com');
  });

  it('prefers the adb options of `appium:flutter`', async () => {
    await create(android({connectTimeout: 300, adbPort: 5039}, {'appium:adbPort': 5038}));
    assert.equal(plugin.bridgeSpecs[0].adbPort, 5039);
  });

  it('validates the adb options and rejects unknown ones, without calling the driver', async () => {
    for (const [flutter, message] of [
      [{adbPort: 1.5}, /adbPort' must be an integer between 1 and 65535/],
      [{remoteAdbHost: ' '}, /remoteAdbHost' must be a non-empty string/],
      [{dartVmServicePort: 1}, /Unknown.*dartVmServicePort. Known options: adbPort, /],
    ] as const) {
      await assert.rejects(create(android({connectTimeout: 300, ...flutter})), message);
    }
    assert.deepEqual(seen, []);
  });

  it('cannot forward the VM service port through a remote adb server', async () => {
    const remote = {'appium:remoteAdbHost': 'adb.example.com'};
    await assert.rejects(create(android({connectTimeout: 300}, remote)), /forward it yourself.*vmServiceUrl/);
    assert.deepEqual(seen, []);
    await create(android({connectTimeout: 300, vmServiceUrl: vm.url}, remote));
    assert.equal(plugin.bridgeSpecs[0].remoteAdbHost, 'adb.example.com');
  });

  it('forwards through a local adb server given by name', async () => {
    await create(android({connectTimeout: 300}, {'appium:remoteAdbHost': 'localhost'}));
    assert.deepEqual(bridge.forwards, [48000]);
  });

  it('rejects capability sets for different platforms', async () => {
    await assert.rejects(
      create({alwaysMatch: {'appium:flutter': true}, firstMatch: [{platformName: 'Android'}, {platformName: 'iOS'}]}),
      /needs one platform/,
    );
    assert.deepEqual(seen, []);
  });

  it('passes the adb options to the bridge', async () => {
    await create(android({connectTimeout: 300, adbPort: 5038, remoteAdbHost: 'adb.example.com', vmServiceUrl: vm.url}));
    assert.deepEqual(plugin.bridgeSpecs[0], {
      platform: 'android',
      udid: 'emulator-5554',
      adbPort: 5038,
      remoteAdbHost: 'adb.example.com',
    });
  });

  it('ends the host session and releases the device when the app cannot be reached', async () => {
    await vm.stop();
    await assert.rejects(
      create(android()),
      (err: Error) =>
        err.name === 'SessionNotCreatedError' && /Could not connect to the Flutter app within 300 ms/.test(err.message),
    );
    assert.deepEqual(deleted, ['sid']);
    assert.equal(bridge.releases, 1);
    assert.equal(plugin._session, undefined);
  });

  it('fails when the VM service belongs to another process', async () => {
    bridge.pids = [999];
    await assert.rejects(create(android()), /served by process 321, but io\.example\.app runs as 999/);
    assert.deepEqual(deleted, ['sid']);
  });

  it('starts in the native context and connects on entering FLUTTER', async () => {
    await create(android({connectTimeout: 300, initialContext: 'NATIVE_APP'}));
    assert.equal(plugin._session?.isConnected, false);
    assert.equal(vm.received('getVM').length, 0);
    assert.equal(await plugin.getCurrentContext(async () => 'NATIVE_APP'), 'NATIVE_APP');
    assert.equal(await plugin.setContext(noNext, driver, 'FLUTTER'), null);
    assert.deepEqual(hostContexts, ['NATIVE_APP'], 'the host leaves a webview first');
    assert.equal(plugin._session?.isConnected, true);
    assert.equal(await plugin.getCurrentContext(noNext), 'FLUTTER');
  });

  it('stays where it was when the connection for FLUTTER fails', async () => {
    await create(android({connectTimeout: 150, initialContext: 'NATIVE_APP'}));
    await vm.stop();
    await assert.rejects(plugin.setContext(noNext, driver, 'FLUTTER'), /Could not connect/);
    assert.deepEqual(hostContexts, [], 'the host context was not changed');
    assert.equal(await plugin.getCurrentContext(async () => 'WEBVIEW_1'), 'WEBVIEW_1');
  });

  it('leaves the FLUTTER context through the host, and keeps it when the host refuses', async () => {
    await create(android());
    await assert.rejects(
      plugin.setContext(
        async () => {
          throw new Error('no such context');
        },
        driver,
        'WEBVIEW_x',
      ),
      /no such context/,
    );
    assert.equal(await plugin.getCurrentContext(noNext), 'FLUTTER');
    assert.equal(await plugin.setContext(async () => null, driver, 'NATIVE_APP'), null);
    assert.equal(await plugin.getCurrentContext(async () => 'NATIVE_APP'), 'NATIVE_APP');
  });

  it('ends the session: closes the connection and releases the device before the driver deletes it', async () => {
    await create(android());
    const order: string[] = [];
    assert.equal(
      await plugin.deleteSession(async () => (order.push(`driver, released ${bridge.releases}`), 'deleted')),
      'deleted',
    );
    assert.deepEqual(order, ['driver, released 1']);
    assert.equal(plugin._session, undefined);
    assert.equal(plugin._options, undefined);
    assert.equal(await plugin.getCurrentContext(async () => 'NATIVE_APP'), 'NATIVE_APP');
  });

  it('ends the session even when the driver fails to delete it', async () => {
    await create(android());
    await assert.rejects(
      plugin.deleteSession(async () => {
        throw new Error('delete failed');
      }),
      /delete failed/,
    );
    assert.equal(plugin._session, undefined);
  });

  it('ends the session on unexpected shutdown', async () => {
    await create(android());
    await plugin.onUnexpectedShutdown();
    assert.equal(plugin._session, undefined);
    assert.equal(bridge.releases, 1);
  });

  it('refuses Flutter commands outside the FLUTTER context', async () => {
    await create(android({connectTimeout: 300, initialContext: 'NATIVE_APP'}));
    await assert.rejects(plugin._activeSession(driver), /Switch to the FLUTTER context first/);
  });

  it('reads the app id from the option, the host result or the host driver, in that order', async () => {
    await create(android({connectTimeout: 300, initialContext: 'NATIVE_APP', appId: 'io.option'}));
    assert.equal(plugin._appId({opts: {appPackage: 'io.host'}} as any), 'io.option');
    await plugin.deleteSession(async () => null);
    await create(android({connectTimeout: 300, initialContext: 'NATIVE_APP'}));
    assert.equal(plugin._appId({opts: {appPackage: 'io.host'}} as any), 'io.example.app');
    await plugin.deleteSession(async () => null);
    await create(android({connectTimeout: 300, initialContext: 'NATIVE_APP'}), () => result({udid: 'x'}));
    assert.equal(plugin._appId({opts: {appPackage: 'io.host'}} as any), 'io.host');
    assert.equal(plugin._appId(), undefined);
  });
});
