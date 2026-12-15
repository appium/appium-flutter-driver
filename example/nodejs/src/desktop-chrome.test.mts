import assert from 'node:assert/strict';
import {EOL} from 'node:os';
import {test} from 'node:test';

import {byText} from 'appium-flutter-finder';
import {remote} from 'webdriverio';

import * as scenarios from './scenarios.mts';

const platformName = {win32: 'Windows', darwin: 'Mac', linux: 'Linux'}[process.platform];
const browserName = process.env.FLUTTER_TEST_BROWSER ?? 'chrome';

test(`desktop ${browserName} Flutter commands`, {timeout: 10 * 60_000}, async (t) => {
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
  const step = scenarios.steps(t);
  try {
    await driver.url('http://127.0.0.1:8080');
    const {button, count} = scenarios.keys;
    await driver.execute('flutter:waitFor', button, 30000);

    await step('finder waits, assertions, and element gestures', () =>
      scenarios.finderAndGestures(driver, {verifyLongPress: false}),
    );

    await step('session health, synchronization, and application data', async () => {
      assert.equal(await driver.execute('flutter:getVMServiceUrl'), null);
      await driver.execute('flutter:waitUntilNoTransientCallbacks', 5000);
      await scenarios.healthAndData(driver);
    });

    await step('geometry, diagnostics, semantics, and screenshot', async () => {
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
      await assert.rejects(driver.execute('flutter:setSemantics', 'true'), /expects a boolean/);
      await scenarios.geometry(driver);
      await scenarios.screenshot(driver);
    });

    await step('text entry, clearing, and submitting', async () => {
      await driver.execute('flutter:setTextEntryEmulation', false);
      await assert.rejects(driver.elementSendKeys(scenarios.keys.field, 'disabled'), /Text emulation is disabled/);
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
      await driver.execute('flutter:setTextEntryEmulation', true);
      await scenarios.textEntry(driver);
    });

    await step('scrolls until lazy list items become visible and tappable', () =>
      scenarios.scrolling(driver, {dyScroll: -200, durationMilliseconds: 200, waitTimeoutMilliseconds: 15000}),
    );

    await step('returns a WebDriver timeout when a gesture exceeds the scroll budget', async () => {
      const response = await fetch(`http://127.0.0.1:4723/session/${driver.sessionId}/execute/sync`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          script: 'flutter:scrollUntilTapable',
          args: [
            scenarios.keys.list,
            {item: byText('absent'), dyScroll: -120, durationMilliseconds: 3000, waitTimeoutMilliseconds: 350},
          ],
        }),
      });
      assert.equal((await response.json()).value.error, 'timeout');
    });

    await step('registered application command extensions', async () => {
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

    await step('returns a WebDriver unsupported operation for unrecognized execute commands', async () => {
      for (const script of ['flutter:unknownCommand', 'unknownCommand']) {
        const response = await fetch(`http://127.0.0.1:4723/session/${driver.sessionId}/execute/sync`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({script, args: []}),
        });
        assert.equal(response.status, 500);
        const {value} = await response.json();
        assert.equal(value.error, 'unsupported operation');
        assert.equal(value.message, `Command not supported: "${script}"`);
      }
    });

    await step('reports commands requiring a mobile device or a Dart VM', async () => {
      for (const command of ['getVMInfo', 'clearTimeline', 'getIsolate', 'setIsolateId', 'connectObservatoryWsUrl', 'launchApp']) {
        await assert.rejects(driver.execute('flutter:' + command), /requires a mobile app or a Dart VM Service connection/);
      }
    });

    await step('round-trips clipboard text on the configured origin', async () => {
      const encoded = Buffer.from(`こんにちは${EOL}Flutter`).toString('base64');
      await driver.execute('flutter:setClipboard', encoded);
      await assert.rejects(driver.execute('flutter:setClipboard', '!!!'), /Invalid base64 clipboard content/);
      assert.equal(await driver.execute('flutter:getClipboard'), encoded);
      await driver.execute('flutter:setClipboard', '');
      assert.equal(await driver.execute('flutter:getClipboard'), '');
    });

    await step('navigates back to the Flutter app', async () => {
      await driver.url('about:blank');
      await driver.back();
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
    });
  } finally {
    await driver.deleteSession();
  }
});
