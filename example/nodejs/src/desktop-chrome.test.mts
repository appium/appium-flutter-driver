import assert from 'node:assert/strict';
import {EOL} from 'node:os';
import {test} from 'node:test';

import {byText, byType, byValueKey} from 'appium-flutter-finder';
import {remote} from 'webdriverio';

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
    const button = byValueKey('increment');
    const count = byValueKey('count');
    await driver.execute('flutter:waitFor', button, 30000);
    await t.test('finder waits, assertions, and element gestures', async () => {
      assert.equal(await driver.getElementText(count), '0');
      await driver.execute('flutter:assertVisible', {text: '0'});
      await driver.execute('flutter:assertTappable', {key: 'increment'});
      assert.equal(await driver.execute('flutter:waitForTappable', button, 5000), button);
      await driver.elementClick(button);
      const previousCount = byText('0');
      assert.equal(await driver.execute('flutter:waitForAbsent', previousCount, 5000), previousCount);
      await driver.execute('flutter:assertNotVisible', previousCount);
      assert.equal(await driver.getElementText(count), '1');
      await driver.execute('flutter:clickElement', button);
      assert.equal(await driver.getElementText(count), '2');
      await driver.execute('flutter:longTap', button, {durationMilliseconds: 600, frequency: 30});
    });

    await t.test('session health, synchronization, and application data', async () => {
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
      assert.equal(await driver.execute('flutter:getVMServiceUrl'), null);
      await driver.execute('flutter:forceGC');
      for (const enabled of [false, true]) {
        const reply = await driver.execute('flutter:setFrameSync', enabled, 2000);
        assert.equal(reply.isError, false);
      }
      await driver.execute('flutter:waitForCondition', 'NoTransientCallbacksCondition');
      await driver.execute('flutter:waitUntilNoTransientCallbacks', 5000);
      await driver.execute('flutter:waitForFirstFrame');
      const message = 'data: "こんにちは"';
      const reply = await driver.execute('flutter:requestData', message);
      assert.equal(reply.response.message, message);
    });

    await t.test('geometry, diagnostics, semantics, and screenshot', async () => {
      assert.match(await driver.getOrientation(), /^(PORTRAIT|LANDSCAPE)$/);
      const center = await driver.execute('flutter:getOffset', button, {offsetType: 'center'});
      assert.ok(center.dx > 0 && center.dy > 0);
      assert.deepEqual(await driver.execute('flutter:getCenter', button), center);
      for (const corner of ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']) {
        const point = await driver.execute('flutter:get' + corner, button);
        assert.ok(Number.isFinite(point.dx) && Number.isFinite(point.dy));
      }
      assert.match(await driver.execute('flutter:getLayerTree'), /Layer/);
      assert.match(await driver.execute('flutter:getRenderTree'), /Render/);
      for (const command of ['getWidgetDiagnostics', 'getRenderObjectDiagnostics']) {
        const result = await driver.execute('flutter:' + command, count, {subtreeDepth: 1, includeProperties: false});
        assert.ok(result.description);
      }
      assert.equal(await driver.execute('flutter:setSemantics', true, 5000), true);
      assert.equal(await driver.execute('flutter:setSemantics', true), false);
      assert.ok(Number.isInteger(await driver.execute('flutter:getSemanticsId', button)));
      const handleCount = async () => Number((await driver.execute('flutter:requestData', 'semanticsHandleCount')).response.message);
      const beforeRelease = await handleCount();
      const changed = await driver.execute('flutter:setSemantics', false);
      const afterRelease = await handleCount();
      assert.ok(afterRelease < beforeRelease);
      assert.equal(changed, afterRelease === 0);
      assert.equal(await driver.execute('flutter:setSemantics', false), false);
      await assert.rejects(driver.execute('flutter:setSemantics', 'true'), /expects a boolean/);
      assert.equal(
        Buffer.from(await driver.takeScreenshot(), 'base64')
          .subarray(1, 4)
          .toString(),
        'PNG',
      );
    });

    await t.test('text entry, clearing, and submitting', async () => {
      const field = byValueKey('field');
      await driver.execute('flutter:setTextEntryEmulation', false);
      await assert.rejects(driver.elementSendKeys(field, 'disabled'), /Text emulation is disabled/);
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
      await driver.execute('flutter:setTextEntryEmulation', true);
      await driver.elementSendKeys(field, 'initial');
      assert.equal(await driver.getElementText(byType('EditableText')), 'initial');
      await driver.elementClear(field);
      assert.equal(await driver.getElementText(byType('EditableText')), '');
      await driver.execute('flutter:enterText', 'submitted');
      await driver.waitUntil(async () => (await driver.getElementText(byType('EditableText'))) === 'submitted');
      await driver.execute('flutter:sendTextInputAction', 'done');
      await driver.waitUntil(async () => (await driver.getElementText(byValueKey('submitted'))) === 'submitted');
    });

    await t.test('scrolls until lazy list items become visible and tappable', async () => {
      const list = byValueKey('list');
      await driver.execute('flutter:scroll', list, {dx: 0, dy: -100, durationMilliseconds: 150});
      for (const [command, label] of [
        ['scrollUntilVisible', 'Item 15'],
        ['scrollUntilTapable', 'Item 35'],
      ]) {
        const item = byText(label);
        await driver.execute('flutter:' + command, list, {
          item,
          dxScroll: 0,
          dyScroll: -200,
          durationMilliseconds: 200,
          waitTimeoutMilliseconds: 15000,
        });
        await driver.execute('flutter:scrollIntoView', item, {alignment: 0.5});
        await driver.execute('flutter:assertTappable', item);
      }
    });
    await t.test('returns a WebDriver timeout when a gesture exceeds the scroll budget', async () => {
      const response = await fetch(`http://127.0.0.1:4723/session/${driver.sessionId}/execute/sync`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({script: 'flutter:scrollUntilTapable', args: [byValueKey('list'), {
          item: byText('absent'), dyScroll: -120, durationMilliseconds: 3000, waitTimeoutMilliseconds: 350,
        }]}),
      });
      assert.equal((await response.json()).value.error, 'timeout');
    });
    await t.test('registered application command extensions', async () => {
      const text = await driver.execute('flutter:getTextWithCommandExtension', {findBy: count});
      assert.deepEqual(text.response, {success: true, text: await driver.getElementText(count)});
      const drag = await driver.execute('flutter:dragAndDropWithCommandExtension', {
        startX: '50',
        startY: '250',
        endX: '50',
        endY: '200',
        duration: '100',
      });
      assert.equal(drag.response.success, true);
    });

    await t.test('customCommandExtension dispatches to Flutter and propagates extension failures', async () => {
      const command = 'getTextWithCommandExtension';
      const result = await driver.execute('flutter:customCommandExtension', {
        command,
        args: {command: 'ignored', findBy: count, timeout: '5000'},
      });
      assert.deepEqual(result, {success: true, text: await driver.getElementText(count)});
      await assert.rejects(
        driver.execute('flutter:customCommandExtension', {command: 'unregisteredExtension'}),
        /Cannot execute command unregisteredExtension/,
      );
    });

    await t.test('returns a WebDriver unsupported operation for unrecognized execute commands', async () => {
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

    await t.test('reports commands requiring a mobile device or a Dart VM', async () => {
      for (const command of [
        'getVMInfo',
        'clearTimeline',
        'getIsolate',
        'setIsolateId',
        'connectObservatoryWsUrl',
        'launchApp',
      ]) {
        await assert.rejects(
          driver.execute('flutter:' + command),
          /requires a mobile app or a Dart VM Service connection/,
        );
      }
    });

    await t.test('round-trips clipboard text on the configured origin', async () => {
      const encoded = Buffer.from(`こんにちは${EOL}Flutter`).toString('base64');
      await driver.execute('flutter:setClipboard', encoded);
      await assert.rejects(driver.execute('flutter:setClipboard', '!!!'), /Invalid base64 clipboard content/);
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
