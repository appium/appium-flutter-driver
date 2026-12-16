import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import {XCUITestDriver} from 'appium-xcuitest-driver';
import {errors} from 'appium/driver.js';

import {desiredCapConstraints} from '../build/lib/desired-caps.js';
import {FlutterDriver} from '../build/lib/driver.js';

it('loads the driver entry point as ESM', async () => {
  const {FlutterDriver: LoadedFlutterDriver} = await import('../build/lib/driver.js');

  assert.equal(typeof LoadedFlutterDriver, 'function');
});

describe('FlutterDriver capabilities and proxy state', () => {
  for (const [platformName, NativeDriver] of [
    ['iOS', XCUITestDriver],
    ['Android', AndroidUiautomator2Driver],
  ] as const) {
    it(`forwards security settings and orientation commands to the ${platformName} driver`, async (t) => {
      t.mock.method(NativeDriver.prototype, 'createSession', async () => {});
      t.mock.method(NativeDriver.prototype, 'deleteSession', async () => {});
      const driver = new FlutterDriver({}, false);
      driver.relaxedSecurityEnabled = true;
      driver.allowInsecure = ['*:allowed'];
      driver.denyInsecure = ['*:denied'];
      await driver.createSession({alwaysMatch: {platformName}, firstMatch: [{}]});
      t.after(() => driver.deleteSession());
      const proxy = driver.proxydriver;
      assert.ok(proxy);
      assert.equal(proxy.relaxedSecurityEnabled, true);
      assert.deepEqual(proxy.allowInsecure, driver.allowInsecure);
      assert.deepEqual(proxy.denyInsecure, driver.denyInsecure);

      t.mock.method(proxy, 'setContext', async () => {});
      t.mock.method(proxy, 'getOrientation', async () => 'PORTRAIT');
      const set = t.mock.method(proxy, 'setOrientation', async () => {});
      for (const context of ['FLUTTER', 'NATIVE_APP']) {
        await driver.setContext(context);
        assert.equal(await driver.executeCommand('getOrientation'), 'PORTRAIT');
        await driver.executeCommand('setOrientation', 'LANDSCAPE');
      }
      assert.deepEqual(
        set.mock.calls.map((call) => call.arguments),
        [['LANDSCAPE'], ['LANDSCAPE']],
      );
    });
  }

  it('defines expected constraint types and supported platforms', () => {
    assert.deepEqual(Object.keys(desiredCapConstraints).sort(), [
      'adbPort',
      'app',
      'avd',
      'chromedriverPort',
      'clipboardOrigin',
      'dartVmServicePort',
      'forwardingPort',
      'headless',
      'maxRetryCount',
      'observatoryWsUri',
      'platformName',
      'remoteAdbHost',
      'retryBackoffTime',
      'skipPortForward',
      'udid',
    ]);
    assert.deepEqual(desiredCapConstraints.platformName.inclusionCaseInsensitive, [
      'iOS',
      'Android',
      'Mac',
      'Windows',
      'Linux',
    ]);
    assert.equal(desiredCapConstraints.platformName.presence, true);
  });

  it('validateDesiredCaps accepts valid capabilities across platforms and rejects invalid types', () => {
    const driver = new FlutterDriver({}, true);

    for (const platformName of ['iOS', 'Android', 'Mac', 'Windows', 'Linux', 'android']) {
      assert.equal(
        driver.validateDesiredCaps({
          platformName,
          app: '/path/to/app',
          maxRetryCount: 3,
          retryBackoffTime: 500,
          skipPortForward: true,
          headless: false,
          dartVmServicePort: 8181,
          chromedriverPort: 9515,
          clipboardOrigin: 'https://example.com',
          observatoryWsUri: 'ws://127.0.0.1:8181/ws',
        } as never),
        true,
      );
    }

    assert.throws(() => driver.validateDesiredCaps({} as never), errors.SessionNotCreatedError);
    assert.throws(() => driver.validateDesiredCaps({platformName: 'Solaris'} as never), errors.SessionNotCreatedError);
    assert.throws(
      () => driver.validateDesiredCaps({platformName: 'Android', maxRetryCount: 'not-a-number'} as never),
      errors.SessionNotCreatedError,
    );
    assert.throws(
      () => driver.validateDesiredCaps({platformName: 'Android', skipPortForward: 'yes'} as never),
      errors.SessionNotCreatedError,
    );
    assert.throws(
      () => driver.validateDesiredCaps({platformName: 'Android', observatoryWsUri: 123} as never),
      errors.SessionNotCreatedError,
    );
  });

  it('setUrl, getProxyAvoidList, proxyActive, and canProxy reflect session state', async () => {
    const driver = new FlutterDriver({}, false);
    await assert.rejects(driver.setUrl('https://example.com'), errors.UnsupportedOperationError);
    assert.deepEqual(driver.getProxyAvoidList(), []);
    assert.equal(driver.canProxy(), false);
    assert.equal(driver.proxyActive(), false);

    driver.proxyWebViewActive = true;
    (driver as unknown as {currentContext: string}).currentContext = 'WEBVIEW_1';
    assert.ok(driver.getProxyAvoidList().length > 0);
    assert.equal(driver.canProxy(), true);
    assert.equal(driver.proxyActive(), true);
  });
});
