import assert from 'node:assert/strict';
import {it} from 'node:test';

import {execute} from '../lib/commands/execute.js';
import {AndroidPlatform, AndroidSession} from '../lib/platforms/android.js';
import {DesktopChromiumPlatform} from '../lib/platforms/desktop-chromium.js';
import {findPlatform, listPlatformNames} from '../lib/platforms/index.js';
import {IosPlatform, IosSession} from '../lib/platforms/ios.js';
import {NativeDesktopPlatform} from '../lib/platforms/native-desktop.js';
import {noopLog} from './server.js';

it('finds the platform that the capabilities request', () => {
  assert.ok(findPlatform({platformName: 'Android'}) instanceof AndroidPlatform);
  assert.ok(findPlatform({platformName: 'iOS'}) instanceof IosPlatform);
  assert.ok(findPlatform({platformName: 'Mac'}) instanceof NativeDesktopPlatform);
  assert.ok(findPlatform({platformName: 'Windows'}) instanceof NativeDesktopPlatform);
  assert.ok(findPlatform({platformName: 'Mac', browserName: 'chrome'}) instanceof DesktopChromiumPlatform);
  assert.ok(findPlatform({platformName: 'Linux'}) instanceof DesktopChromiumPlatform);
  assert.equal(findPlatform({platformName: 'Plan9'}), undefined);
  assert.equal(findPlatform({}), undefined);
});

it('lists the platform names for the unsupported platform error', () => {
  assert.deepEqual(listPlatformNames(), ['android', 'ios', 'mac', 'windows', 'linux']);
});

it('rejects flutter:launchApp on a platform that cannot launch an app', async () => {
  const session = new AndroidSession({} as never, {}, noopLog as never);
  const driver = {log: noopLog, _platformSession: session, _transport: session.transport};
  await assert.rejects(execute.call(driver as never, 'flutter:launchApp', ['com.example']), /requires an iOS device/);
});

it('closes the VM connection when a mobile session stops', async () => {
  for (const Session of [AndroidSession, IosSession]) {
    const session = new Session({} as never, {}, noopLog as never);
    const disposed: string[] = [];
    session.transport.socket = {dispose: () => disposed.push('dispose')} as never;

    await session.stop();

    assert.deepEqual(disposed, ['dispose']);
    assert.equal(session.transport.socket, null);
  }
});
