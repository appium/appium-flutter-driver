// Runs against the Flutter test app on an Android emulator through the UiAutomator2 driver and @appium/flutter-plugin.
// Needs `appium --use-plugins=flutter`; environment variables are described in example/nodejs/README.md.
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {byType} from 'appium-flutter-finder';
import {remote} from 'webdriverio';

import * as scenarios from './scenarios.mts';

assert.ok(process.env.FLUTTER_TEST_APP, 'FLUTTER_TEST_APP must point to the app under test');
const appId = 'io.appium.flutter_test_app';

// Session creation (app install, UiAutomator2 server) is slow; the steps have their own limits
test('android Flutter plugin commands', {timeout: 15 * 60_000}, async (t) => {
  const driver = await remote({
    hostname: '127.0.0.1',
    port: 4723,
    logLevel: 'error',
    connectionRetryCount: 0,
    connectionRetryTimeout: 600000,
    capabilities: {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:udid': process.env.ANDROID_UDID ?? 'emulator-5554',
      'appium:deviceName': 'Android',
      'appium:app': process.env.FLUTTER_TEST_APP,
      'appium:newCommandTimeout': 300,
      'appium:flutter': true,
      ...JSON.parse(process.env.FLUTTER_TEST_CAPS ?? '{}'),
    },
  });
  const step = scenarios.steps(t, driver);
  try {
    const {button, count, field} = scenarios.keys;
    const editableText = byType('EditableText');
    assert.equal(await driver.getContext(), 'FLUTTER');
    assert.equal(await driver.execute('flutter:waitFor', button, 30000), button);

    await step('session health and the VM service', async () => {
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
      assert.match(await driver.execute('flutter:getVMServiceUrl'), /^ws:\/\/127\.0\.0\.1:\d+\/ws$/);
      assert.equal(await driver.execute('flutter:checkCondition', 'waitFor', button, 5000), true);
    });

    await step('reads and taps elements', async () => {
      assert.equal(await driver.getElementText(count), '0');
      await driver.elementClick(button);
      assert.equal(await driver.getElementText(count), '1');
    });

    await step('enters and clears text', async () => {
      await driver.elementSendKeys(field, 'initial');
      assert.equal(await driver.getElementText(editableText), 'initial');
      await driver.elementClear(field);
      assert.equal(await driver.getElementText(editableText), '');
    });

    await step('screenshot in the FLUTTER context', () => scenarios.screenshot(driver));

    await step('switches between the native and Flutter contexts', async () => {
      assert.deepEqual(await driver.getContexts(), ['NATIVE_APP', 'FLUTTER']);
      await driver.switchContext('NATIVE_APP');
      try {
        assert.match(await driver.getPageSource(), /hierarchy/);
        await scenarios.screenshot(driver);
      } finally {
        await driver.switchContext('FLUTTER');
      }
      assert.equal(await driver.getContext(), 'FLUTTER');
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
    });

    await step('keeps the state of a running app that is brought back', async () => {
      assert.equal(await driver.getElementText(count), '1');
      await driver.execute('mobile: pressKey', {keycode: 3}); // HOME
      await driver.execute('mobile: activateApp', {appId});
      await driver.execute('flutter:waitFor', button, 30000);
      assert.equal(await driver.getElementText(count), '1');
    });

    await step('reconnects after the app is terminated and activated again', async () => {
      await driver.execute('mobile: terminateApp', {appId});
      await driver.execute('mobile: activateApp', {appId});
      await driver.execute('flutter:waitFor', button, 30000);
      assert.equal(await driver.getElementText(count), '0');
    });
  } finally {
    await step.close();
  }
});
