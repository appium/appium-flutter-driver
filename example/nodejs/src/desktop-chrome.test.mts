import assert from 'node:assert/strict';
import {EOL} from 'node:os';
import {test} from 'node:test';

import {remote} from 'webdriverio';

import * as scenarios from './scenarios.mts';

const platformName = {win32: 'Windows', darwin: 'Mac', linux: 'Linux'}[process.platform];
const browserName = process.env.FLUTTER_TEST_BROWSER ?? 'chrome';

test(`desktop ${browserName} Flutter commands`, async (t) => {
  const driver = await remote({
    hostname: '127.0.0.1',
    port: 4723,
    logLevel: 'error',
    connectionRetryCount: 0,
    capabilities: {
      platformName,
      browserName,
      'wdio:enforceWebDriverClassic': true,
      'appium:automationName': 'Flutter',
      'appium:headless': true,
      'appium:clipboardOrigin': 'http://127.0.0.1:8080',
    },
  });
  try {
    await driver.url('http://127.0.0.1:8080');
    const {button, count} = scenarios.keys;
    await driver.execute('flutter:waitFor', button, 30000);

    await t.test('finder waits, assertions, and element gestures', () =>
      scenarios.finderAndGestures(driver, {verifyLongPress: false}),
    );

    await t.test('session health, synchronization, and application data', async () => {
      assert.equal(await driver.execute('flutter:getVMServiceUrl'), null);
      await driver.execute('flutter:waitUntilNoTransientCallbacks', 5000);
      await scenarios.healthAndData(driver);
    });

    await t.test('geometry, diagnostics, semantics, and screenshot', async () => {
      assert.match(await driver.getOrientation(), /^(PORTRAIT|LANDSCAPE)$/);
      assert.equal(await driver.execute('flutter:setSemantics', true, 5000), true);
      assert.equal(await driver.execute('flutter:setSemantics', true), false);
      const handleCount = async () =>
        Number((await driver.execute('flutter:requestData', 'semanticsHandleCount')).response.message);
      const beforeRelease = await handleCount();
      const changed = await driver.execute('flutter:setSemantics', false);
      const afterRelease = await handleCount();
      assert.ok(afterRelease < beforeRelease);
      assert.equal(changed, afterRelease === 0);
      assert.equal(await driver.execute('flutter:setSemantics', false), false);
      await scenarios.geometry(driver);
      await scenarios.screenshot(driver);
    });

    await t.test('text entry, clearing, and submitting', async () => {
      await driver.execute('flutter:setTextEntryEmulation', false);
      await assert.rejects(driver.elementSendKeys(scenarios.keys.field, 'disabled'), /Text emulation is disabled/);
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
      await driver.execute('flutter:setTextEntryEmulation', true);
      await scenarios.textEntry(driver);
    });

    await t.test('scrolls until lazy list items become visible and tappable', () =>
      scenarios.scrolling(driver, {dyScroll: -200, durationMilliseconds: 200, waitTimeoutMilliseconds: 15000}),
    );

    await t.test('registered application command extensions', async () => {
      await scenarios.commandExtensions(driver);
      // The extension takes its own command name and ignores the one in args.
      const result = await driver.execute('flutter:customCommandExtension', {
        command: 'getTextWithCommandExtension',
        args: {command: 'ignored', findBy: count, timeout: '5000'},
      });
      assert.deepEqual(result, {success: true, text: await driver.getElementText(count)});
      await assert.rejects(
        driver.execute('flutter:customCommandExtension', {command: 'unregisteredExtension'}),
        /Cannot execute command unregisteredExtension/,
      );
    });

    await t.test('round-trips clipboard text on the configured origin', async () => {
      const encoded = Buffer.from(`こんにちは${EOL}Flutter`).toString('base64');
      await driver.execute('flutter:setClipboard', encoded);
      assert.equal(await driver.execute('flutter:getClipboard'), encoded);
      await driver.execute('flutter:setClipboard', '');
      assert.equal(await driver.execute('flutter:getClipboard'), '');
    });

    await t.test('navigates back to the Flutter app', async () => {
      await driver.url('about:blank');
      await driver.back();
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
    });
  } finally {
    await driver.deleteSession();
  }
});
