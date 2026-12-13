import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';

import {byText, byType, byValueKey} from 'appium-flutter-finder';
import {remote} from 'webdriverio';

function serviceUrlFromMachineLog(log: string) {
  for (const line of log.split(/\r?\n/)) {
    if (!line.startsWith('[') || !line.endsWith(']')) continue;
    const events = JSON.parse(line);
    const url = events.find(event => event.event === 'app.debugPort')?.params.wsUri;
    if (url) return url;
    if (events.some(event => event.event === 'app.stop')) {
      throw new Error('Flutter stopped before publishing the VM Service URL. See flutter-errors.log.');
    }
  }
}

async function checkFlutterExitFile(path: string) {
  let exitCode: string;
  try {
    exitCode = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error(`flutter run exited (${exitCode.trim()}). See flutter-errors.log.`);
}

async function findServiceUrl() {
  if (process.env.FLUTTER_VM_SERVICE_WS_URI) return process.env.FLUTTER_VM_SERVICE_WS_URI;
  const deadline = Date.now() + 10 * 60 * 1000;
  do {
    const log = await readFile(process.env.FLUTTER_MACHINE_LOG, 'utf8');
    const url = serviceUrlFromMachineLog(log);
    if (url) return url;
    if (process.env.FLUTTER_EXIT_FILE) {
      await checkFlutterExitFile(process.env.FLUTTER_EXIT_FILE);
    }
    await delay(250);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for the desktop app Dart VM Service');
}

test('attaches to the desktop counter and reconnects to the same app', async (t) => {
  const endpoint = new URL(await findServiceUrl());
  const expectedEndpoint = new URL(endpoint);
  if (endpoint.hostname === '127.0.0.1') endpoint.hostname = 'localhost';
  if (expectedEndpoint.hostname === 'localhost') expectedEndpoint.hostname = '127.0.0.1';
  const attach = () => remote({
    hostname: '127.0.0.1',
    port: 4723,
    logLevel: 'error',
    connectionRetryCount: 0,
    capabilities: {
      platformName: process.env.FLUTTER_TEST_PLATFORM ?? (process.platform === 'win32' ? 'Windows' : 'Mac'),
      'appium:automationName': 'Flutter',
      'appium:observatoryWsUri': endpoint.href,
      'wdio:enforceWebDriverClassic': true,
    },
  });
  const count = byValueKey('count');
  const driver = await attach();
  let beforeDetach;
  try {
    const button = byValueKey('increment');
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
      await driver.execute('flutter:assertVisible', {text: 'Long pressed'});
      assert.equal(await driver.getElementText(count), '2');
    });

    await t.test('session health, synchronization, and application data', async () => {
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
      assert.equal(await driver.execute('flutter:getVMServiceUrl'), expectedEndpoint.href);
      const isolate = await driver.execute('flutter:getIsolate');
      const vm = await driver.execute('flutter:getVMInfo');
      assert.ok(vm.isolates.some(entry => entry.id === isolate.id));
      assert.equal((await driver.execute('flutter:setIsolateId', isolate.id)).id, isolate.id);
      await driver.execute('flutter:clearTimeline');
      await driver.execute('flutter:connectObservatoryWsUrl');
      await driver.execute('flutter:forceGC');
      for (const enabled of [false, true]) {
        const reply = await driver.execute('flutter:setFrameSync', enabled, 2000);
        assert.equal(reply.isError, false);
      }
      await driver.execute('flutter:waitForCondition', 'NoTransientCallbacksCondition');
      await driver.execute('flutter:waitForFirstFrame');
      const message = 'data: "こんにちは"';
      const reply = await driver.execute('flutter:requestData', message);
      assert.equal(reply.response.message, message);
    });

    await t.test('geometry, diagnostics, semantics, and screenshot', async () => {
      const center = await driver.execute('flutter:getOffset', button, {offsetType: 'center'});
      assert.ok(center.dx > 0 && center.dy > 0);
      assert.deepEqual(await driver.execute('flutter:getCenter', button), center);
      for (const corner of ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']) {
        const point = await driver.execute('flutter:get' + corner, button);
        assert.ok(Number.isFinite(point.dx) && Number.isFinite(point.dy));
      }
      assert.match(await driver.execute('flutter:getRenderTree'), /Render/);
      for (const command of ['getWidgetDiagnostics', 'getRenderObjectDiagnostics']) {
        const result = await driver.execute('flutter:' + command, count, {subtreeDepth: 1, includeProperties: false});
        assert.ok(result.description);
      }
      assert.match(await driver.execute('flutter:getLayerTree'), /Layer/);
      await driver.execute('flutter:setSemantics', true);
      try {
        assert.ok(Number.isInteger(await driver.execute('flutter:getSemanticsId', button)));
      } finally {
        await driver.execute('flutter:setSemantics', false);
      }
      await driver.execute('flutter:waitUntilNoTransientCallbacks');
      assert.equal(
        Buffer.from(await driver.takeScreenshot(), 'base64')
          .subarray(1, 4)
          .toString(),
        'PNG',
      );
    });

    await t.test('text entry, clearing, and submitting', async () => {
      const field = byValueKey('field');
      for (const enabled of [false, true]) {
        const reply = await driver.execute('flutter:setTextEntryEmulation', enabled);
        assert.equal(reply.isError, false);
      }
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
          dyScroll: -100,
          durationMilliseconds: 400,
          waitTimeoutMilliseconds: 30000,
        });
        await driver.execute('flutter:scrollIntoView', item, {alignment: 0.5, timeout: 5000});
        await driver.execute('flutter:assertTappable', item);
      }
    });
    await t.test('registered application command extensions', async () => {
      const text = await driver.execute('flutter:getTextWithCommandExtension', {findBy: count});
      assert.deepEqual(text.response, {success: true, text: await driver.getElementText(count)});
      const custom = await driver.execute('flutter:customCommandExtension', {
        command: 'getTextWithCommandExtension', args: {findBy: count},
      });
      assert.deepEqual(custom, text.response);
      const drag = await driver.execute('flutter:dragAndDropWithCommandExtension', {
        startX: '50',
        startY: '250',
        endX: '50',
        endY: '200',
        duration: '100',
      });
      assert.equal(drag.response.success, true);
    });

    beforeDetach = await driver.getElementText(count);
  } finally {
    await driver.deleteSession();
  }
  const second = await attach();
  try {
    assert.equal(await second.getElementText(count), beforeDetach);
  } finally {
    await second.deleteSession();
  }
});
