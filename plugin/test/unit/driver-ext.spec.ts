import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {DriverCommandError, DriverCommandTimeoutError, VmRequestTimeoutError} from '../../lib/errors.js';
import {VmClient} from '../../lib/vm/client.js';
import {sendDriverCommand} from '../../lib/vm/driver-ext.js';
import {FakeVm} from './fake-vm.js';

describe('sendDriverCommand', () => {
  let vm: FakeVm;
  let client: VmClient;

  beforeEach(async () => {
    vm = await new FakeVm().start();
    client = await VmClient.connect(vm.url);
  });
  afterEach(async () => {
    await client.close();
    await vm.stop();
  });

  it('sends the command with the isolate id and returns the response', async () => {
    vm.onDriver('get_text', () => ({isError: false, response: {text: '3'}}));
    const response = await sendDriverCommand(client, 'isolates/1', {
      command: 'get_text',
      finderType: 'ByValueKey',
      keyValueString: 'count',
    });
    assert.deepEqual(response, {text: '3'});
    assert.deepEqual(vm.received('ext.flutter.driver')[0].params, {
      command: 'get_text',
      finderType: 'ByValueKey',
      keyValueString: 'count',
      isolateId: 'isolates/1',
    });
  });

  it('turns an extension failure into DriverCommandError with the response', async () => {
    vm.onDriver('tap', () => ({isError: true, response: 'no such widget'}));
    await assert.rejects(
      sendDriverCommand(client, 'isolates/1', {command: 'tap'}),
      (err: DriverCommandError) =>
        err instanceof DriverCommandError &&
        !(err instanceof DriverCommandTimeoutError) &&
        err.command === 'tap' &&
        err.response === 'no such widget',
    );
  });

  it("tells the extension's own wait timeout apart", async () => {
    const message = 'Timeout while executing waitFor: TimeoutException after 0:00:05.000000';
    vm.onDriver('waitFor', () => ({isError: true, response: message}));
    await assert.rejects(
      sendDriverCommand(client, 'isolates/1', {command: 'waitFor'}),
      (err: Error) => err instanceof DriverCommandTimeoutError && err.message === message,
    );
  });

  it("does not take another command's timeout text for a wait timeout", async () => {
    vm.onDriver('tap', () => ({isError: true, response: 'Timeout while executing waitFor: x'}));
    await assert.rejects(
      sendDriverCommand(client, 'isolates/1', {command: 'tap'}),
      (err: Error) => !(err instanceof DriverCommandTimeoutError),
    );
  });

  it('fails when the extension returns nothing', async () => {
    vm.onDriver('tap', () => null);
    await assert.rejects(sendDriverCommand(client, 'isolates/1', {command: 'tap'}), /no reply/);
  });

  it('applies the reply deadline', async () => {
    vm.delay = 150;
    await assert.rejects(sendDriverCommand(client, 'isolates/1', {command: 'tap'}, 30), VmRequestTimeoutError);
  });
});
