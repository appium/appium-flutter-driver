import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {FakeBridge} from './fake-bridge.js';
import {FakeVm} from './fake-vm.js';
import {TestPlugin} from './test-plugin.js';

const finder = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const LIST = {finderType: 'ByValueKey', keyValueString: 'list', keyValueType: 'String'};
const ITEM = {finderType: 'ByText', text: 'Item 5'};
const list = finder(LIST);
const item = finder(ITEM);
const reply = (response: unknown = {}) => ({isError: false, response});
const timedOut = (command: string) => ({
  isError: true,
  response: `Timeout while executing ${command}: TimeoutException`,
});
const never = () => new Promise<never>(() => {});

describe('scroll scripts', () => {
  let vm: FakeVm;
  let plugin: TestPlugin;
  const driver: any = {setContext: async () => null, deleteSession: async () => null};
  const noNext = async () => {
    throw new Error('next() must not be called');
  };
  const run = (script: string, ...args: unknown[]) => plugin.execute(noNext, driver, `flutter:${script}`, args);
  const sent = () => vm.received('ext.flutter.driver').map(({params: {isolateId: _isolate, ...rest}}) => rest);
  const commands = () => sent().map((r) => r.command);

  beforeEach(async () => {
    vm = await new FakeVm({pid: 321}).start();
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

  describe('scroll', () => {
    it('drags by an offset; the duration goes in microseconds', async () => {
      vm.onDriver('scroll', () => reply());
      await run('scroll', list, {dx: 0, dy: -100, durationMilliseconds: 150});
      assert.deepEqual(sent().at(-1), {...LIST, dx: 0, dy: -100, duration: 150_000, frequency: 60, command: 'scroll'});
    });

    it('rejects gestures that make no sense', async () => {
      for (const bad of [
        {dx: 0, dy: 0, durationMilliseconds: 100},
        {dx: '1', dy: 1, durationMilliseconds: 100},
        {dx: 1, dy: 1},
        {dx: 1, dy: 1, durationMilliseconds: -1},
        {dx: 1, dy: 1, durationMilliseconds: 100, frequency: 0},
      ]) {
        await assert.rejects(run('scroll', list, bad), {name: 'InvalidArgumentError'}, JSON.stringify(bad));
      }
      assert.deepEqual(sent(), []);
    });
  });

  describe('scrollIntoView', () => {
    it('sends the alignment and the timeout', async () => {
      vm.onDriver('scrollIntoView', () => reply());
      await run('scrollIntoView', item, {alignment: 0.5, timeout: 2000});
      assert.deepEqual(sent().at(-1), {...ITEM, alignment: 0.5, timeout: 2000, command: 'scrollIntoView'});
      await run('scrollIntoView', item);
      assert.deepEqual(sent().at(-1), {...ITEM, alignment: 0, command: 'scrollIntoView'});
      await assert.rejects(run('scrollIntoView', item, {alignment: 'top'}), {name: 'InvalidArgumentError'});
    });
  });

  describe('scrollUntil*', () => {
    const options = {item, dxScroll: 0, dyScroll: -200, durationMilliseconds: 50, waitTimeoutMilliseconds: 3000};

    it('looks, then drags, one step at a time, and scrolls the item into view', async () => {
      let looks = 0;
      vm.onDriver('waitFor', () => (++looks < 3 ? timedOut('waitFor') : reply()))
        .onDriver('scroll', () => reply())
        .onDriver('scrollIntoView', () => reply());
      assert.deepEqual(await run('scrollUntilVisible', list, {...options, alignment: 0.5}), {});
      assert.deepEqual(commands(), ['waitFor', 'scroll', 'waitFor', 'scroll', 'waitFor', 'scrollIntoView']);
      assert.deepEqual(sent()[1], {
        ...LIST,
        dx: 0,
        dy: -200,
        duration: 50_000,
        frequency: 60,
        timeout: sent()[1].timeout,
        command: 'scroll',
      });
      assert.equal(sent()[0].timeout, 300);
      assert.deepEqual([sent().at(-1)?.alignment], [0.5]);
    });

    it('scrollUntilTapable waits for the item to be tappable', async () => {
      vm.onDriver('waitForTappable', () => reply()).onDriver('scrollIntoView', () => reply());
      await run('scrollUntilTapable', list, options);
      assert.deepEqual(commands(), ['waitForTappable', 'scrollIntoView']);
    });

    it('does not scroll when the item is there', async () => {
      vm.onDriver('waitFor', () => reply()).onDriver('scrollIntoView', () => reply());
      await run('scrollUntilVisible', list, options);
      assert.equal(commands().includes('scroll'), false);
    });

    it('keeps looking when a gesture is held back by a busy list', async () => {
      let drags = 0;
      let found = false;
      vm.onDriver('waitFor', () => (found ? reply() : timedOut('waitFor')))
        .onDriver('scroll', () => (++drags === 1 ? timedOut('scroll') : ((found = true), reply())))
        .onDriver('scrollIntoView', () => reply());
      await run('scrollUntilVisible', list, options);
      assert.equal(drags, 2);
    });

    it('looks again when a gesture gets no reply, instead of waiting for the deadline', async () => {
      let drags = 0;
      let moved = false;
      vm.onDriver('waitFor', () => (moved ? reply() : timedOut('waitFor')))
        .onDriver('scroll', () => ((moved = true), ++drags === 1 ? never() : reply()))
        .onDriver('scrollIntoView', () => reply());
      const started = Date.now();
      await run('scrollUntilVisible', list, {...options, waitTimeoutMilliseconds: 10_000});
      assert.equal(drags, 1);
      assert.ok(Date.now() - started < 6000, `took ${Date.now() - started} ms`);
    });

    it('ends with a timeout when the item never shows up', async () => {
      vm.onDriver('waitFor', () => timedOut('waitFor')).onDriver('scroll', () => reply());
      const started = Date.now();
      await assert.rejects(run('scrollUntilVisible', list, {...options, waitTimeoutMilliseconds: 600}), {
        name: 'TimeoutError',
        message: /Stop scrolling as timeout 600 ms/,
      });
      assert.ok(Date.now() - started < 1500, 'stopped at the deadline');
    });

    it('does not wait for replies that never come, past the deadline', async () => {
      vm.onDriver('waitFor', never).onDriver('scroll', never);
      const started = Date.now();
      await assert.rejects(run('scrollUntilVisible', list, {...options, waitTimeoutMilliseconds: 500}), {
        name: 'TimeoutError',
      });
      assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
      // A step that gets no reply does not break the next command
      vm.onDriver('get_health', () => reply({status: 'ok'}));
      assert.equal(await run('checkHealth'), 'ok');
    });

    it('ends with a timeout when the scroll into view gets no reply in time', async () => {
      vm.onDriver('waitFor', () => reply()).onDriver('scrollIntoView', never);
      await assert.rejects(run('scrollUntilVisible', list, {...options, waitTimeoutMilliseconds: 400}), {
        name: 'TimeoutError',
      });
    });

    it('stops when the gesture does not fit in the time left', async () => {
      vm.onDriver('waitFor', () => timedOut('waitFor'));
      await assert.rejects(
        run('scrollUntilVisible', list, {...options, durationMilliseconds: 5000, waitTimeoutMilliseconds: 1000}),
        {name: 'TimeoutError'},
      );
      assert.equal(commands().includes('scroll'), false);
    });

    it('passes on the errors of the app', async () => {
      vm.onDriver('waitFor', () => timedOut('waitFor')).onDriver('scroll', () => ({
        isError: true,
        response: 'no list',
      }));
      await assert.rejects(run('scrollUntilVisible', list, options), {name: 'UnknownError', message: /no list/});
    });

    it('rejects invalid options without a request', async () => {
      for (const bad of [
        {...options, item: undefined},
        {...options, dyScroll: 0},
        {...options, dxScroll: 'a'},
        {...options, durationMilliseconds: -1},
        {...options, waitTimeoutMilliseconds: -1},
        {...options, waitTimeoutMilliseconds: 1.5},
        {...options, alignment: 'x'},
      ]) {
        await assert.rejects(run('scrollUntilVisible', list, bad), {name: 'InvalidArgumentError'}, JSON.stringify(bad));
      }
      assert.deepEqual(sent(), []);
    });
  });
});
