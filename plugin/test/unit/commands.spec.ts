import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {FakeBridge} from './fake-bridge.js';
import {FakeVm} from './fake-vm.js';
import {TestPlugin} from './test-plugin.js';

const finder = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const button = finder({finderType: 'ByValueKey', keyValueString: 'increment', keyValueType: 'String'});
const field = finder({finderType: 'ByValueKey', keyValueString: 'field', keyValueType: 'String'});
const reply = (response: unknown) => ({isError: false, response});
const failure = (response: unknown) => ({isError: true, response});

describe('commands in the FLUTTER context', () => {
  let vm: FakeVm;
  let plugin: TestPlugin;
  let bridge: FakeBridge;
  const driver: any = {setContext: async () => null, deleteSession: async () => null};
  const noNext = async () => {
    throw new Error('next() must not be called');
  };
  const next = async () => 'host';
  const run = (script: string, ...args: unknown[]) => plugin.execute(noNext, driver, script, args);
  const driverRequests = () =>
    vm.received('ext.flutter.driver').map(({params: {isolateId: _isolate, ...rest}}) => rest);

  const start = async (flutter: object = {connectTimeout: 300}, resultCaps: object = {}, requestCaps: object = {}) => {
    await plugin.createSession(
      async () => ({
        protocol: 'W3C',
        value: ['sid', {udid: 'emulator-5554', appPackage: 'io.example.app', ...resultCaps}, 'W3C'],
      }),
      driver,
      {alwaysMatch: {platformName: 'Android', 'appium:flutter': flutter, ...requestCaps}} as any,
    );
  };
  const startIos = async (flutter: object = {connectTimeout: 300}) => {
    await plugin.createSession(
      async () => ({protocol: 'W3C', value: ['sid', {udid: 'SIM-1', bundleId: 'io.example.App'}, 'W3C']}),
      driver,
      {alwaysMatch: {platformName: 'iOS', 'appium:flutter': flutter}} as any,
    );
  };

  beforeEach(async () => {
    vm = await new FakeVm({pid: 321}).start();
    bridge = new FakeBridge(vm);
    plugin = new TestPlugin('flutter', bridge);
  });
  afterEach(async () => {
    await plugin.deleteSession(async () => null);
    await vm.stop();
  });

  describe('flutter: scripts', () => {
    it('go to the driver without the capability or for other scripts', async () => {
      assert.equal(await plugin.execute(next, driver, 'flutter:checkHealth', []), 'host');
      await start();
      assert.equal(await plugin.execute(next, driver, 'mobile: shell', []), 'host');
      assert.equal(await plugin.executeAsync(next, driver, 'return 1', []), 'host');
      assert.deepEqual(driverRequests(), []);
    });

    it('run in the app and are the same for execute and executeAsync', async () => {
      await start();
      vm.onDriver('get_health', () => reply({status: 'ok'}));
      assert.equal(await run('flutter:checkHealth'), 'ok');
      assert.equal(await plugin.executeAsync(noNext, driver, ' flutter : checkHealth ', []), 'ok');
      assert.deepEqual(driverRequests(), [{command: 'get_health'}, {command: 'get_health'}]);
    });

    it('need the FLUTTER context', async () => {
      await start({connectTimeout: 300, initialContext: 'NATIVE_APP'});
      await assert.rejects(run('flutter:checkHealth'), {name: 'InvalidContextError'});
      await assert.rejects(run('flutter:unknown'), {name: 'InvalidContextError'});
      await plugin.setContext(noNext, driver, 'FLUTTER');
      assert.equal(await run('flutter:getVMServiceUrl'), vm.url);
    });

    it('reject unknown commands', async () => {
      await start();
      await assert.rejects(run('flutter:nope'), {
        name: 'UnsupportedOperationError',
        message: /Command not supported: "flutter:nope"/,
      });
      await assert.rejects(run('flutter:toString'), {name: 'UnsupportedOperationError'});
    });

    it('map driver timeouts and failures to W3C errors', async () => {
      await start();
      vm.onDriver('waitFor', () => failure('Timeout while executing waitFor: TimeoutException after 0:00:01'));
      await assert.rejects(run('flutter:waitFor', button, 1000), {name: 'TimeoutError'});
      vm.onDriver('get_health', () => failure('boom'));
      await assert.rejects(run('flutter:checkHealth'), {name: 'UnknownError', message: /get_health.*boom/});
    });
  });

  describe('wait commands', () => {
    it('send the finder and the limit, and return the finder', async () => {
      await start();
      vm.onDriver('waitFor', () => reply({}));
      assert.equal(await run('flutter:waitFor', button, 3000), button);
      assert.deepEqual(driverRequests().at(-1), {
        finderType: 'ByValueKey',
        keyValueString: 'increment',
        keyValueType: 'String',
        timeout: 3000,
        command: 'waitFor',
      });
      assert.equal(await run('flutter:waitFor', button), button);
      assert.equal('timeout' in driverRequests().at(-1)!, false);
    });

    it('accept element objects and validate arguments', async () => {
      await start();
      vm.onDriver('waitForAbsent', () => reply({}));
      const element = {'element-6066-11e4-a52e-4f735466cecf': button};
      assert.deepEqual(await run('flutter:waitForAbsent', element), element);
      await assert.rejects(run('flutter:waitFor', 'not-a-finder'), {name: 'InvalidArgumentError'});
      await assert.rejects(run('flutter:waitFor'), {name: 'InvalidArgumentError'});
      await assert.rejects(run('flutter:waitFor', button, '5'), {name: 'InvalidArgumentError'});
      await assert.rejects(run('flutter:waitFor', button, -1), {name: 'InvalidArgumentError'});
    });

    it('check a condition instead of failing', async () => {
      await start();
      vm.onDriver('waitForTappable', () => reply({}));
      assert.equal(await run('flutter:checkCondition', 'waitForTappable', button), true);
      assert.equal(driverRequests().at(-1)!.timeout, 5000);
      vm.onDriver('waitForTappable', () => failure('Timeout while executing waitForTappable: late'));
      assert.equal(await run('flutter:checkCondition', 'waitForTappable', button, 100), false);
      vm.onDriver('waitForTappable', () => failure('other'));
      await assert.rejects(run('flutter:checkCondition', 'waitForTappable', button), {name: 'UnknownError'});
      await assert.rejects(run('flutter:checkCondition', 'checkHealth', button), {name: 'InvalidArgumentError'});
    });

    it('give the VM reply more time than the command waits', async () => {
      await start();
      vm.delay = 30;
      vm.onDriver('waitFor', () => reply({}));
      // The command's own limit is short, but the reply is allowed to take longer than it
      assert.equal(await run('flutter:waitFor', button, 1), button);
    });
  });

  describe('element commands', () => {
    it('go to the driver for its own ids outside the FLUTTER context', async () => {
      await start({connectTimeout: 300, initialContext: 'NATIVE_APP'});
      assert.equal(await plugin.click(next, driver, 'native-id'), 'host');
      assert.equal(await plugin.getText(next, driver, 'native-id'), 'host');
      await assert.rejects(plugin.click(noNext, driver, button), {name: 'InvalidContextError', message: /FLUTTER/});
    });

    it('go to the driver without the capability, finders included', async () => {
      assert.equal(await plugin.click(next, driver, button), 'host');
    });

    it('reject the driver ids in the FLUTTER context', async () => {
      await start();
      await assert.rejects(plugin.click(noNext, driver, 'native-id'), {
        name: 'InvalidContextError',
        message: /NATIVE_APP/,
      });
      await assert.rejects(plugin.setValue(noNext, driver, 'x', 'native-id'), {name: 'InvalidContextError'});
    });

    it('click taps the finder', async () => {
      await start();
      vm.onDriver('tap', () => reply({}));
      assert.equal(await plugin.click(noNext, driver, button), null);
      assert.deepEqual(driverRequests(), [
        {finderType: 'ByValueKey', keyValueString: 'increment', keyValueType: 'String', command: 'tap'},
      ]);
    });

    it('getText reads the text', async () => {
      await start();
      vm.onDriver('get_text', () => reply({text: '7'}));
      assert.equal(await plugin.getText(noNext, driver, button), '7');
    });

    it('setValue focuses the field, then enters the text', async () => {
      await start();
      vm.onDriver('tap', () => reply({})).onDriver('enter_text', () => reply({}));
      await plugin.setValue(noNext, driver, 'abc', field);
      assert.deepEqual(
        driverRequests().map((r) => [r.command, r.text]),
        [
          ['tap', undefined],
          ['enter_text', 'abc'],
        ],
      );
      const sentBefore = driverRequests().length;
      await assert.rejects(plugin.setValue(noNext, driver, 5, field), {name: 'InvalidArgumentError'});
      await assert.rejects(plugin.setValue(noNext, driver, ['a', 'b'], field), {name: 'InvalidArgumentError'});
      assert.equal(driverRequests().length, sentBefore, 'invalid text does not focus the field');
    });

    it('clear enters an empty text', async () => {
      await start();
      vm.onDriver('tap', () => reply({})).onDriver('enter_text', () => reply({}));
      await plugin.clear(noNext, driver, field);
      assert.equal(driverRequests().at(-1)!.text, '');
    });
  });

  describe('mobile: activateApp', () => {
    const activate = (appId?: string) => plugin.execute(next, driver, 'mobile: activateApp', [{appId}]);
    const extras = '--ei vm-service-port 48000 --ez disable-service-auth-codes true';

    it('starts the app with the pinned VM service port', async () => {
      await start();
      assert.equal(await activate('io.example.app'), null);
      assert.deepEqual(bridge.launches, [['io.example.app', extras]]);
    });

    it('keeps the other launch arguments of the session', async () => {
      await start({connectTimeout: 300}, {optionalIntentArguments: `${extras} --es mode test`});
      await activate('io.example.app');
      assert.deepEqual(bridge.launches, [['io.example.app', `${extras} --es mode test`]]);
    });

    it('falls back to the requested launch arguments when the driver does not report them', async () => {
      await start({connectTimeout: 300}, {}, {'appium:optionalIntentArguments': '--es mode test'});
      await activate('io.example.app');
      assert.deepEqual(bridge.launches, [['io.example.app', `${extras} --es mode test`]]);
    });

    it('works outside the FLUTTER context', async () => {
      await start({connectTimeout: 300, initialContext: 'NATIVE_APP'});
      await activate('io.example.app');
      assert.equal(bridge.launches.length, 1);
    });

    it('leaves other apps, other sessions and other pins to the driver', async () => {
      assert.equal(await activate('io.example.app'), 'host', 'no capability');
      await start();
      assert.equal(await activate('com.other.app'), 'host');
      assert.equal(await activate(), 'host');
      assert.deepEqual(bridge.launches, []);
    });

    it('leaves a session attached to a VM service URL to the driver', async () => {
      await start({connectTimeout: 300, vmServiceUrl: vm.url});
      assert.equal(await activate('io.example.app'), 'host');
      assert.deepEqual(bridge.launches, []);
    });

    it('fails with the launch error, and the next command reconnects to the app', async () => {
      await start();
      bridge.launch = async () => {
        throw new Error('no activity');
      };
      await assert.rejects(activate('io.example.app'), /no activity/);
      vm.drop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      vm.onDriver('get_health', () => reply({status: 'ok'}));
      assert.equal(await run('flutter:checkHealth'), 'ok');
    });
  });

  describe('on iOS', () => {
    const launch = (options: unknown) => plugin.execute(next, driver, 'mobile: launchApp', [options]);
    const flags = ['--vm-service-port=48000', '--disable-service-auth-codes'];

    it('leaves `mobile: activateApp` to the host, which keeps the pinned port', async () => {
      await startIos();
      assert.equal(await plugin.execute(next, driver, 'mobile: activateApp', [{bundleId: 'io.example.App'}]), 'host');
      assert.equal(await plugin.execute(next, driver, 'mobile: activateApp', [{appId: 'io.example.App'}]), 'host');
    });

    it('adds the pinned flags to the arguments of `mobile: launchApp`, which the host receives', async () => {
      await startIos();
      const options: any = {bundleId: 'io.example.App', arguments: ['--foo', '--vm-service-port=1']};
      assert.equal(await launch(options), 'host');
      assert.deepEqual(options.arguments, [...flags, '--foo']);
      const bare: any = {bundleId: 'io.example.App'};
      await launch(bare);
      assert.deepEqual(bare.arguments, flags);
    });

    it('warns that string arguments cannot carry the pinned flags', async () => {
      await startIos();
      const warnings: string[] = [];
      (plugin as any).log.warn = (message: string) => warnings.push(message);
      await launch({bundleId: 'io.example.App', arguments: '--foo'});
      assert.match(warnings[0], /not an array.*not pinned/);
    });

    it('leaves other apps, other argument shapes and sessions without a pinned port alone', async () => {
      const other: any = {bundleId: 'com.other.App'};
      const text: any = {bundleId: 'io.example.App', arguments: '--foo'};
      assert.equal(await launch(other), 'host', 'no session');
      await startIos();
      await launch(other);
      await launch(text);
      await launch(undefined);
      assert.deepEqual([other, text], [{bundleId: 'com.other.App'}, {bundleId: 'io.example.App', arguments: '--foo'}]);
      await plugin.deleteSession(async () => null);
      await startIos({connectTimeout: 300, vmServiceUrl: vm.url});
      const attached: any = {bundleId: 'io.example.App'};
      await launch(attached);
      assert.deepEqual(attached, {bundleId: 'io.example.App'});
    });

    it('does not change `mobile: launchApp` on Android', async () => {
      await start();
      const options: any = {bundleId: 'io.example.app'};
      await launch(options);
      assert.deepEqual(options, {bundleId: 'io.example.app'});
    });
  });

  describe('screenshot', () => {
    it('is the driver screenshot in the FLUTTER context', async () => {
      await start();
      vm.onDriver('screenshot', () => reply({data: 'PNG'}));
      assert.equal(await plugin.getScreenshot(noNext, driver), 'PNG');
      assert.deepEqual(driverRequests(), [{command: 'screenshot', format: '4'}]);
    });

    it('is the driver’s in other contexts', async () => {
      await start({connectTimeout: 300, initialContext: 'NATIVE_APP'});
      assert.equal(await plugin.getScreenshot(next, driver), 'host');
    });

    it('falls back to the engine screenshot', async () => {
      await start();
      vm.on('_flutter.screenshot', () => ({screenshot: 'ENGINE'}));
      vm.onDriver('screenshot', () => failure('unknown command'));
      assert.equal(await plugin.getScreenshot(noNext, driver), 'ENGINE');
      vm.onDriver('screenshot', () => reply({}));
      assert.equal(await plugin.getScreenshot(noNext, driver), 'ENGINE');
    });

    it('does not hide a lost connection behind the fallback', async () => {
      await start();
      vm.onDriver('screenshot', () => {
        vm.drop();
        return new Promise(() => {});
      });
      await assert.rejects(plugin.getScreenshot(noNext, driver), {name: 'UnknownError', message: /closed/});
      assert.deepEqual(vm.received('_flutter.screenshot'), []);
    });
  });
});
