import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {FakeBridge} from './fake-bridge.js';
import {FakeVm} from './fake-vm.js';
import {TestPlugin} from './test-plugin.js';

const finder = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const button = finder({finderType: 'ByValueKey', keyValueString: 'increment', keyValueType: 'String'});
const BUTTON = {finderType: 'ByValueKey', keyValueString: 'increment', keyValueType: 'String'};
const reply = (response: unknown = {}) => ({isError: false, response});
const failure = (response: unknown) => ({isError: true, response});

describe('flutter: scripts', () => {
  let vm: FakeVm;
  let plugin: TestPlugin;
  const driver: any = {setContext: async () => null, deleteSession: async () => null};
  const noNext = async () => {
    throw new Error('next() must not be called');
  };
  const run = (script: string, ...args: unknown[]) => plugin.execute(noNext, driver, `flutter:${script}`, args);
  const sent = () => vm.received('ext.flutter.driver').map(({params: {isolateId: _isolate, ...rest}}) => rest);
  const last = () => sent().at(-1);

  beforeEach(async () => {
    vm = await new FakeVm({pid: 321, isolates: ['isolates/1', 'isolates/2']}).start();
    plugin = new TestPlugin('flutter', new FakeBridge(vm));
    await plugin.createSession(
      async () => ({protocol: 'W3C', value: ['sid', {udid: 'emulator-5554', appPackage: 'io.example.app'}, 'W3C']}),
      driver,
      {alwaysMatch: {platformName: 'Android', 'appium:flutter': {connectTimeout: 300}}} as any,
    );
  });
  afterEach(async () => {
    await plugin.deleteSession(async () => null);
    await vm.stop();
  });

  describe('assertions', () => {
    it('wait with the limit, and for visibility when asserting visible', async () => {
      vm.onDriver('waitFor', () => reply())
        .onDriver('waitForAbsent', () => reply())
        .onDriver('waitForTappable', () => reply());
      assert.equal(await run('assertVisible', button), null);
      assert.deepEqual(last(), {...BUTTON, visible: true, timeout: 5000, command: 'waitFor'});
      await run('assertNotVisible', button, 100);
      assert.deepEqual(last(), {...BUTTON, timeout: 100, command: 'waitForAbsent'});
      await run('assertTappable', button);
      assert.deepEqual(last(), {...BUTTON, timeout: 5000, command: 'waitForTappable'});
    });

    it('take `key`, `text`, `label`, raw finders and element objects', async () => {
      vm.onDriver('waitFor', () => reply());
      await run('assertVisible', {key: 'increment'});
      assert.deepEqual(last(), {...BUTTON, visible: true, timeout: 5000, command: 'waitFor'});
      await run('assertVisible', {key: 42});
      assert.deepEqual([last()?.keyValueString, last()?.keyValueType], [42, 'int']);
      await run('assertVisible', {text: '0'});
      assert.equal(last()?.finderType, 'ByText');
      await run('assertVisible', {label: 'Tip'});
      assert.deepEqual([last()?.finderType, last()?.text], ['ByTooltipMessage', 'Tip']);
      await run('assertVisible', BUTTON);
      assert.equal(last()?.keyValueString, 'increment');
      await run('assertVisible', {'element-6066-11e4-a52e-4f735466cecf': button});
      assert.equal(last()?.keyValueString, 'increment');
      await assert.rejects(run('assertVisible', {ELEMENT: button}), {name: 'InvalidArgumentError'});
      await assert.rejects(run('assertVisible', {other: 1}), {name: 'InvalidArgumentError'});
      await assert.rejects(run('assertVisible'), {name: 'InvalidArgumentError'});
    });

    it('report a failed assertion with the limit', async () => {
      vm.onDriver('waitFor', () => failure('Timeout while executing waitFor: late'));
      await assert.rejects(run('assertVisible', button, 50), {
        name: 'TimeoutError',
        message: /Assertion failed on command "waitFor" within 50ms/,
      });
      vm.onDriver('waitFor', () => failure('boom'));
      await assert.rejects(run('assertVisible', button), {name: 'UnknownError', message: /Assertion failed.*boom/s});
    });
  });

  describe('geometry', () => {
    it('reads offsets', async () => {
      vm.onDriver('get_offset', () => reply({dx: 1, dy: 2}));
      assert.deepEqual(await run('getCenter', button), {dx: 1, dy: 2});
      assert.deepEqual(last(), {...BUTTON, offsetType: 'center', command: 'get_offset'});
      for (const [name, type] of [
        ['getTopLeft', 'topLeft'],
        ['getTopRight', 'topRight'],
        ['getBottomLeft', 'bottomLeft'],
        ['getBottomRight', 'bottomRight'],
      ]) {
        await run(name, button);
        assert.equal(last()?.offsetType, type);
      }
      await run('getOffset', button, {offsetType: 'topLeft'});
      assert.equal(last()?.offsetType, 'topLeft');
      await assert.rejects(run('getOffset', button, {offsetType: 'middle'}), {name: 'InvalidArgumentError'});
      await assert.rejects(run('getOffset', button), {name: 'InvalidArgumentError'});
    });

    it('reads the trees', async () => {
      vm.onDriver('get_layer_tree', () => reply({tree: 'Layer'})).onDriver('get_render_tree', () =>
        reply({tree: 'Render'}),
      );
      assert.equal(await run('getLayerTree', 3000), 'Layer');
      assert.equal(last()?.timeout, 3000);
      assert.equal(await run('getRenderTree'), 'Render');
    });

    it('reads diagnostics with defaults', async () => {
      vm.onDriver('get_diagnostics_tree', () => reply({description: 'd'}));
      assert.deepEqual(await run('getWidgetDiagnostics', button), {description: 'd'});
      assert.deepEqual(last(), {
        ...BUTTON,
        diagnosticsType: 'widget',
        includeProperties: true,
        subtreeDepth: 0,
        command: 'get_diagnostics_tree',
      });
      await run('getRenderObjectDiagnostics', button, {subtreeDepth: 1, includeProperties: false});
      assert.deepEqual(last(), {
        ...BUTTON,
        diagnosticsType: 'renderObject',
        includeProperties: false,
        subtreeDepth: 1,
        command: 'get_diagnostics_tree',
      });
    });

    it('switches semantics and reads ids', async () => {
      vm.onDriver('set_semantics', () => reply({changedState: true})).onDriver('get_semantics_id', () =>
        reply({id: 7}),
      );
      assert.equal(await run('setSemantics', true, 5000), true);
      assert.deepEqual(last(), {enabled: true, timeout: 5000, command: 'set_semantics'});
      await assert.rejects(run('setSemantics', 'true'), {name: 'InvalidArgumentError', message: /expects a boolean/});
      assert.equal(await run('getSemanticsId', button), 7);
    });
  });

  describe('text', () => {
    it('returns the extension reply of the entry commands, failures included', async () => {
      vm.onDriver('enter_text', () => reply({})).onDriver('set_text_entry_emulation', () =>
        failure('Text emulation is disabled'),
      );
      assert.deepEqual(await run('enterText', 'abc'), {isError: false, response: {}});
      assert.deepEqual(last(), {text: 'abc', command: 'enter_text'});
      assert.deepEqual(await run('setTextEntryEmulation', false), {
        isError: true,
        response: 'Text emulation is disabled',
      });
      await assert.rejects(run('enterText', 5), {name: 'InvalidArgumentError'});
      await assert.rejects(run('setTextEntryEmulation', 'no'), {name: 'InvalidArgumentError'});
    });

    it('sends only the known text input actions', async () => {
      vm.onDriver('send_text_input_action', () => reply({}));
      await run('sendTextInputAction', 'done');
      assert.deepEqual(last(), {action: 'done', command: 'send_text_input_action'});
      for (const bad of ['finish', 3, undefined]) {
        await assert.rejects(run('sendTextInputAction', bad), {
          name: 'InvalidArgumentError',
          message: /Valid actions are/,
        });
      }
    });
  });

  describe('synchronization', () => {
    it('waits for conditions', async () => {
      vm.onDriver('waitForCondition', () => reply({}));
      await run('waitForCondition', 'NoPendingFrameCondition');
      assert.deepEqual(last(), {conditionName: 'NoPendingFrameCondition', command: 'waitForCondition'});
      await run('waitUntilNoTransientCallbacks', 5000);
      assert.deepEqual(last(), {
        conditionName: 'NoTransientCallbacksCondition',
        timeout: 5000,
        command: 'waitForCondition',
      });
      await run('waitForFirstFrame');
      assert.equal(last()?.conditionName, 'FirstFrameRasterizedCondition');
      await assert.rejects(run('waitForCondition'), {name: 'InvalidArgumentError'});
    });

    it('sets frame sync and returns the reply', async () => {
      vm.onDriver('set_frame_sync', () => reply({}));
      assert.deepEqual(await run('setFrameSync', false, 2000), {isError: false, response: {}});
      assert.deepEqual(last(), {enabled: false, timeout: 2000, command: 'set_frame_sync'});
      await assert.rejects(run('setFrameSync', 'x'), {name: 'InvalidArgumentError'});
    });
  });

  describe('gestures', () => {
    it('clickElement taps with a short wait by default', async () => {
      vm.onDriver('tap', () => reply({}));
      await run('clickElement', button);
      assert.deepEqual(last(), {...BUTTON, timeout: 1000, command: 'tap'});
      await run('clickElement', button, {timeout: 50});
      assert.equal(last()?.timeout, 50);
    });

    it('longTap holds with a scroll of no distance, in microseconds', async () => {
      vm.onDriver('scroll', () => reply({}));
      await run('longTap', button, {durationMilliseconds: 600, frequency: 30});
      assert.deepEqual(last(), {...BUTTON, dx: 0, dy: 0, duration: 600_000, frequency: 30, command: 'scroll'});
      await run('longTap', button);
      assert.deepEqual([last()?.duration, last()?.frequency], [1_000_000, 60]);
      for (const bad of [
        {durationMilliseconds: '1'},
        {durationMilliseconds: -1},
        {durationMilliseconds: Infinity},
        {durationMilliseconds: NaN},
        {frequency: 0},
        {frequency: -30},
        {frequency: Infinity},
      ]) {
        await assert.rejects(run('longTap', button, bad), {name: 'InvalidArgumentError'}, JSON.stringify(bad));
      }
      await run('longTap', button, {durationMilliseconds: 0});
      assert.equal(last()?.duration, 0);
    });
  });

  describe('application extensions', () => {
    it('return the extension reply of the data channel and the registered commands', async () => {
      vm.onDriver('request_data', (p) => reply({message: p.message}))
        .onDriver('getTextWithCommandExtension', () => reply({success: true, text: '1'}))
        .onDriver('dragAndDropWithCommandExtension', () => reply({success: true}));
      assert.deepEqual(await run('requestData', 'こんにちは'), {isError: false, response: {message: 'こんにちは'}});
      assert.deepEqual(await run('getTextWithCommandExtension', {findBy: 'count'}), {
        isError: false,
        response: {success: true, text: '1'},
      });
      assert.deepEqual(last(), {findBy: 'count', command: 'getTextWithCommandExtension'});
      await run('dragAndDropWithCommandExtension', {startX: '1', startY: '2', endX: '3', endY: '4', duration: '5'});
      assert.deepEqual(last(), {
        startX: '1',
        startY: '2',
        endX: '3',
        endY: '4',
        duration: '5',
        command: 'dragAndDropWithCommandExtension',
      });
    });

    it('run a custom command extension, whose own name wins', async () => {
      vm.onDriver('getTextWithCommandExtension', () => reply({success: true}));
      assert.deepEqual(
        await run('customCommandExtension', {
          command: 'getTextWithCommandExtension',
          args: {command: 'ignored', findBy: 'count'},
        }),
        {success: true},
      );
      assert.deepEqual(last(), {command: 'getTextWithCommandExtension', findBy: 'count'});
      vm.onDriver('unregistered', () => failure('Cannot execute command unregistered'));
      await assert.rejects(run('customCommandExtension', {command: 'unregistered'}), {name: 'UnknownError'});
      for (const bad of [undefined, {}, {command: ' '}, {command: 'x', args: []}]) {
        await assert.rejects(run('customCommandExtension', bad), {name: 'InvalidArgumentError'});
      }
    });
  });

  describe('VM', () => {
    it('reads the VM and the isolate', async () => {
      assert.equal(((await run('getVMInfo')) as any).pid, 321);
      assert.equal(((await run('getIsolate')) as any).id, 'isolates/1');
      assert.equal(((await run('getIsolate', 2)) as any).id, 'isolates/2');
      assert.equal(((await run('getIsolate', 'isolates/2')) as any).id, 'isolates/2');
      await assert.rejects(run('getIsolate', {}), {name: 'InvalidArgumentError'});
    });

    it('sends the commands to the isolate that was set', async () => {
      vm.onDriver('get_health', () => reply({status: 'ok'}));
      assert.equal(((await run('setIsolateId', '2')) as any).id, 'isolates/2');
      await run('checkHealth');
      assert.equal(vm.received('ext.flutter.driver').at(-1)?.params.isolateId, 'isolates/2');
      assert.equal(await run('getVMServiceUrl'), vm.url);
    });

    it('clears the timeline with the public VM method', async () => {
      vm.on('clearVMTimeline', () => ({type: 'Success'}));
      assert.equal(await run('clearTimeline'), null);
      assert.deepEqual(vm.received('_clearVMTimeline'), []);
      vm.on('clearVMTimeline', () => ({type: 'Other'}));
      await assert.rejects(run('clearTimeline'), {name: 'UnknownError', message: /Could not clear the timeline/});
    });

    it('collects garbage in the isolate', async () => {
      vm.on('_collectAllGarbage', () => ({type: 'Success'}));
      assert.equal(await run('forceGC'), null);
      assert.equal(vm.received('_collectAllGarbage')[0].params.isolateId, 'isolates/1');
      vm.on('_collectAllGarbage', () => ({type: 'Error'}));
      await assert.rejects(run('forceGC'), {name: 'UnknownError'});
    });

    it('connects again on request', async () => {
      const before = vm.received('getVM').length;
      assert.equal(await run('connectObservatoryWsUrl'), null);
      assert.equal(vm.received('getVM').length, before + 1);
    });
  });
});
