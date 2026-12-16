import assert from 'node:assert/strict';
import {it} from 'node:test';

import {execute} from '../lib/commands/execute.js';
import {AndroidPlatform, AndroidSession} from '../lib/platforms/android.js';
import {findPlatform} from '../lib/platforms/index.js';
import {IosPlatform} from '../lib/platforms/ios.js';
import {noopLog} from './server.js';

it('finds the platform of a platform name in any case', () => {
  assert.ok(findPlatform('Android') instanceof AndroidPlatform);
  assert.ok(findPlatform('iOS') instanceof IosPlatform);
  assert.equal(findPlatform('Plan9'), undefined);
  assert.equal(findPlatform(undefined), undefined);
});

it('rejects flutter:launchApp on a platform that cannot launch an app', async () => {
  const session = new AndroidSession({} as never, {}, noopLog as never);
  const driver = {log: noopLog, _platformSession: session};
  await assert.rejects(execute.call(driver as never, 'flutter:launchApp', ['com.example']), /requires an iOS device/);
});
