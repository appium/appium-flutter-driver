import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {errors} from 'appium/driver.js';

import {execute} from '../build/lib/commands/execute.js';
import {executeElementCommand} from '../build/lib/sessions/observatory.js';

describe('Flutter commands', () => {
  describe('customCommandExtension', () => {
    it('dispatches the selected extension with its arguments and returns its response', async () => {
      const sent: unknown[] = [];
      const driver = {
        log: {debug() {}},
        executeElementCommand,
        socket: {
          async executeSocketCommand(payload: unknown) {
            sent.push(payload);
            return {isError: false, response: {value: 'ready'}};
          },
        },
      };
      const command = 'readStatus';
      const result = await execute.call(driver, 'flutter:customCommandExtension', [
        {command, args: {widget: 'submit', command: 'other'}},
      ]);
      assert.deepEqual(result, {value: 'ready'});
      await execute.call(driver, 'flutter:customCommandExtension', [{command}]);
      assert.deepEqual(sent, [{command, widget: 'submit'}, {command}]);
    });

    it('propagates errors reported by the extension', async () => {
      const driver = {
        log: {debug() {}},
        executeElementCommand,
        socket: {executeSocketCommand: async () => ({isError: true, response: 'Unknown command readStatus'})},
      };
      await assert.rejects(
        execute.call(driver, 'flutter:customCommandExtension', [{command: 'readStatus'}]),
        /Unknown command readStatus/,
      );
    });

    it('rejects invalid command names and argument maps before dispatch', async () => {
      for (const params of [
        undefined,
        {},
        {command: ' '},
        {command: 'readStatus', args: []},
        {command: 'readStatus', args: null},
      ]) {
        await assert.rejects(execute.call({}, 'flutter:customCommandExtension', [params]), errors.InvalidArgumentError);
      }
    });
  });
});
