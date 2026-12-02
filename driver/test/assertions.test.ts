import assert from 'node:assert/strict';
import {it} from 'node:test';

import {assertVisible} from '../build/lib/commands/assertions.js';
import {FlutterDriver} from '../build/lib/driver.js';

it('loads the ESM finder from the ESM driver', async (t) => {
  const driver = new FlutterDriver({}, false);
  const execute = t.mock.method(driver, 'executeElementCommand', async () => ({}));
  await assertVisible(driver, {key: 'example'});

  const [command, finder, options] = execute.mock.calls[0].arguments;
  assert.ok(finder);
  assert.equal(command, 'waitFor');
  assert.deepEqual(JSON.parse(Buffer.from(finder, 'base64url').toString()), {
    finderType: 'ByValueKey',
    keyValueString: 'example',
    keyValueType: 'String',
  });
  assert.deepEqual(options, {timeout: 5000, visible: true});
});

it('loads the driver entry point as ESM', async () => {
  const {FlutterDriver} = await import('../build/lib/driver.js');

  assert.equal(typeof FlutterDriver, 'function');
});
