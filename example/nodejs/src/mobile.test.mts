// Runs against the Flutter test app on an Android emulator or an iOS simulator.
//   FLUTTER_TEST_PLATFORM  android | ios
//   FLUTTER_TEST_APP       path to flutter_test_app-android.apk or flutter_test_app-iphonesimulator.zip
//   FLUTTER_TEST_CAPS      optional JSON with extra capabilities (for example a prebuilt WDA path)
//   ANDROID_UDID, IOS_UDID, IOS_DEVICE_NAME, IOS_VERSION   optional device selection
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {remote} from 'webdriverio';

import * as scenarios from './scenarios.mts';

const platform = process.env.FLUTTER_TEST_PLATFORM;
assert.ok(platform === 'android' || platform === 'ios', 'FLUTTER_TEST_PLATFORM must be android or ios');
assert.ok(process.env.FLUTTER_TEST_APP, 'FLUTTER_TEST_APP must point to the app under test');
// Different ports keep an Android port forward from blocking a simulator on the same host.
const VM_SERVICE_PORT = platform === 'android' ? 8284 : 8283;

const capabilities = {
  'appium:automationName': 'Flutter',
  'appium:app': process.env.FLUTTER_TEST_APP,
  // A pinned VM service port avoids scraping the device log for the URL.
  'appium:dartVmServicePort': VM_SERVICE_PORT,
  'appium:maxRetryCount': 30,
  'appium:retryBackoffTime': 2000,
  'appium:newCommandTimeout': 300,
  ...(platform === 'android'
    ? {
        platformName: 'Android',
        'appium:udid': process.env.ANDROID_UDID ?? 'emulator-5554',
        'appium:deviceName': 'Android',
      }
    : {
        platformName: 'iOS',
        'appium:deviceName': process.env.IOS_DEVICE_NAME,
        'appium:platformVersion': process.env.IOS_VERSION,
        'appium:udid': process.env.IOS_UDID,
        'appium:wdaLaunchTimeout': 240000,
      }),
  ...JSON.parse(process.env.FLUTTER_TEST_CAPS ?? '{}'),
};
// Known failures are reported as todo (they run, but do not fail the suite) until the driver is fixed.
const SCREENSHOT_ISSUE = 'FLUTTER-context screenshots fail with "Could not capture image screenshot"';
const SCROLL_ISSUE = 'scrollUntilTapable gets no reply from the Dart VM';
const appId = platform === 'android' ? {appId: 'io.appium.flutter_test_app'} : {bundleId: 'io.appium.flutterTestApp'};

test(`${platform} Flutter commands`, async (t) => {
  const driver = await remote({
    hostname: '127.0.0.1',
    port: 4723,
    logLevel: 'error',
    connectionRetryCount: 0,
    // Creating an iOS session installs the app and starts WebDriverAgent.
    connectionRetryTimeout: 600000,
    capabilities: JSON.parse(JSON.stringify(capabilities)),
  });
  try {
    const {button, count} = scenarios.keys;
    await driver.execute('flutter:waitFor', button, 30000);

    await t.test('finder waits, assertions, and element gestures', () => scenarios.finderAndGestures(driver));

    await t.test('session health, VM service, and application data', async () => {
      assert.match(await driver.execute('flutter:getVMServiceUrl'), /^ws:\/\/127\.0\.0\.1:\d+\//);
      const isolate = await driver.execute('flutter:getIsolate');
      const vm = await driver.execute('flutter:getVMInfo');
      assert.ok(vm.isolates.some((entry: {id: string}) => entry.id === isolate.id));
      await driver.execute('flutter:clearTimeline');
      await scenarios.healthAndData(driver);
    });

    await t.test('geometry, diagnostics, and semantics', () => scenarios.geometry(driver));

    // TODO: known driver issue, fix in the driver and remove the todo
    await t.test('screenshot in the FLUTTER context', {todo: SCREENSHOT_ISSUE}, () =>
      scenarios.screenshot(driver),
    );

    await t.test('text entry, clearing, and submitting', () => scenarios.textEntry(driver));

    const scroll = {dyScroll: -200, durationMilliseconds: 200, waitTimeoutMilliseconds: 20000};
    await t.test('scrolls the list', () => scenarios.scrollList(driver));
    await t.test('scrolls until an item is visible', () =>
      scenarios.scrollUntil(driver, 'scrollUntilVisible', 'Item 15', scroll),
    );
    // TODO: known driver issue, fix in the driver and remove the todo
    await t.test('scrolls until an item is tappable', {todo: SCROLL_ISSUE}, () =>
      scenarios.scrollUntil(driver, 'scrollUntilTapable', 'Item 35', scroll),
    );

    await t.test('registered application command extensions', () => scenarios.commandExtensions(driver));

    await t.test('switches between the native and Flutter contexts', async () => {
      assert.deepEqual(await driver.getContexts(), ['NATIVE_APP', 'FLUTTER']);
      await driver.switchContext('NATIVE_APP');
      try {
        assert.match(await driver.getPageSource(), /Long pressed/);
        await scenarios.screenshot(driver);
      } finally {
        await driver.switchContext('FLUTTER');
      }
      assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
    });

    await t.test('keeps the Flutter session across rotations', async () => {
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

    await t.test('reconnects after the app is terminated and activated again', async () => {
      await driver.execute('mobile: terminateApp', appId);
      await driver.execute('mobile: activateApp', appId);
      await driver.execute('flutter:waitFor', button, 30000);
      assert.equal(await driver.getElementText(count), '0');
    });
  } finally {
    await driver.deleteSession();
  }
});
