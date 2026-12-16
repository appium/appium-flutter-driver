// Runs against the Flutter test app on an Android emulator or an iOS simulator through the UiAutomator2 or XCUITest
// driver and @appium/flutter-plugin. Needs `appium --use-plugins=flutter`; environment variables are described in
// example/nodejs/README.md.
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {remote} from 'webdriverio';

import * as scenarios from './scenarios.mts';

const platform = process.env.FLUTTER_TEST_PLATFORM;
assert.ok(platform === 'android' || platform === 'ios', 'FLUTTER_TEST_PLATFORM must be android or ios');
assert.ok(process.env.FLUTTER_TEST_APP, 'FLUTTER_TEST_APP must point to the app under test');
const appId = platform === 'android' ? {appId: 'io.appium.flutter_test_app'} : {bundleId: process.env.FLUTTER_TEST_BUNDLE_ID ?? 'io.appium.flutterTestApp'};

// Session creation (app install, UiAutomator2 server or WebDriverAgent) is slow; the steps have their own limits
test(`${platform} Flutter plugin commands`, {timeout: 20 * 60_000}, async (t) => {
  const driver = await remote({
    hostname: '127.0.0.1',
    port: 4723,
    logLevel: 'error',
    connectionRetryCount: 0,
    connectionRetryTimeout: 600000,
    capabilities: {
      'appium:app': process.env.FLUTTER_TEST_APP,
      'appium:newCommandTimeout': 300,
      'appium:flutter': true,
      ...(platform === 'android'
        ? {
            platformName: 'Android',
            'appium:automationName': 'UiAutomator2',
            'appium:udid': process.env.ANDROID_UDID ?? 'emulator-5554',
            'appium:deviceName': 'Android',
          }
        : {
            platformName: 'iOS',
            'appium:automationName': 'XCUITest',
            'appium:deviceName': process.env.IOS_DEVICE_NAME,
            'appium:platformVersion': process.env.IOS_VERSION,
            'appium:udid': process.env.IOS_UDID,
            'appium:wdaLaunchTimeout': 240000,
          }),
      ...JSON.parse(process.env.FLUTTER_TEST_CAPS ?? '{}'),
    },
  });
  const step = scenarios.steps(t, driver);
  try {
    const {button, count} = scenarios.keys;
    assert.equal(await driver.getContext(), 'FLUTTER');
    assert.equal(await driver.execute('flutter:waitFor', button, 30000), button);

    await step('finder waits, assertions, and element gestures', () => scenarios.finderAndGestures(driver));

    await step('session health, VM service, and application data', async () => {
      assert.match(await driver.execute('flutter:getVMServiceUrl'), /^ws:\/\/127\.0\.0\.1:\d+\/ws$/);
      const isolate = await driver.execute('flutter:getIsolate');
      const vm = await driver.execute('flutter:getVMInfo');
      assert.ok(vm.isolates.some((entry: {id: string}) => entry.id === isolate.id));
      await driver.execute('flutter:clearTimeline');
      assert.equal(await driver.execute('flutter:checkCondition', 'waitFor', button, 5000), true);
      await scenarios.healthAndData(driver);
    });

    await step('geometry, diagnostics, and semantics', () => scenarios.geometry(driver));

    await step('screenshot in the FLUTTER context', () => scenarios.screenshot(driver));

    await step('text entry, clearing, and submitting', () => scenarios.textEntry(driver));

    const scroll = {dyScroll: -200, durationMilliseconds: 200, waitTimeoutMilliseconds: 20000};
    await step('scrolls the list', () => scenarios.scrollList(driver));
    await step('scrolls until an item is visible', () =>
      scenarios.scrollUntil(driver, 'scrollUntilVisible', 'Item 15', scroll),
    );
    await step('scrolls until an item is tappable', () =>
      scenarios.scrollUntil(driver, 'scrollUntilTapable', 'Item 35', scroll),
    );

    await step('registered application command extensions', () => scenarios.commandExtensions(driver));

    await step('switches between the native and Flutter contexts', async () => {
      assert.deepEqual(await driver.getContexts(), ['NATIVE_APP', 'FLUTTER']);
      await driver.switchContext('NATIVE_APP');
      try {
        assert.match(await driver.getPageSource(), /Long pressed/);
        await scenarios.screenshot(driver);
      } finally {
        await driver.switchContext('FLUTTER');
      }
      assert.equal(await driver.getContext(), 'FLUTTER');
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
    });

    await step('keeps the Flutter session across rotations', async () => {
      try {
        await driver.setOrientation('LANDSCAPE');
        assert.equal(await driver.getOrientation(), 'LANDSCAPE');
        await driver.execute('flutter:waitFor', button, 15000);
      } finally {
        await driver.setOrientation('PORTRAIT');
      }
      assert.equal(await driver.getOrientation(), 'PORTRAIT');
      await driver.execute('flutter:waitFor', button, 15000);
    });

    await step('keeps the state of a running app that is brought back', async () => {
      const before = await driver.getElementText(count);
      if (platform === 'android') {
        await driver.execute('mobile: pressKey', {keycode: 3}); // HOME
      } else {
        await driver.execute('mobile: pressButton', {name: 'home'});
      }
      await driver.execute('mobile: activateApp', appId);
      await driver.execute('flutter:waitFor', button, 30000);
      assert.equal(await driver.getElementText(count), before);
    });

    await step('reconnects after the app is terminated and activated again', async () => {
      await driver.execute('mobile: terminateApp', appId);
      await driver.execute('mobile: activateApp', appId);
      await driver.execute('flutter:waitFor', button, 30000);
      assert.equal(await driver.getElementText(count), '0');
    });

    if (platform === 'ios') {
      await step('reconnects after the app is launched again with its own arguments', async () => {
        await driver.execute('mobile: terminateApp', appId);
        await driver.execute('mobile: launchApp', {...appId, arguments: ['-appium-test-argument']});
        await driver.execute('flutter:waitFor', button, 30000);
        assert.equal(await driver.getElementText(count), '0');
      });
    }
  } finally {
    await step.close();
  }
});
