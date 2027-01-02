import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import {XCUITestDriver} from 'appium-xcuitest-driver';
import {errors} from 'appium/driver.js';

import {desiredCapConstraints} from '../lib/desired-caps.js';
import {FlutterDriver} from '../lib/driver.js';

it('loads the driver entry point as ESM', async () => {
  const {FlutterDriver: LoadedFlutterDriver} = await import('../lib/driver.js');

  assert.equal(typeof LoadedFlutterDriver, 'function');
});

describe('FlutterDriver capabilities and proxy state', () => {
  for (const [platformName, NativeDriver] of [
    ['iOS', XCUITestDriver],
    ['Android', AndroidUiautomator2Driver],
  ] as const) {
    it(`forwards security settings and orientation commands to the ${platformName} driver`, async (t) => {
      let duringCreateSession:
        | {
            relaxedSecurityEnabled: boolean;
            allowInsecure: string[];
            denyInsecure: string[];
            allowedEnabled: boolean;
            deniedEnabled: boolean;
          }
        | undefined;
      t.mock.method(NativeDriver.prototype, 'createSession', async function (this: InstanceType<typeof NativeDriver>) {
        duringCreateSession = {
          relaxedSecurityEnabled: this.relaxedSecurityEnabled,
          allowInsecure: [...this.allowInsecure],
          denyInsecure: [...this.denyInsecure],
          allowedEnabled: this.isFeatureEnabled('allowed'),
          deniedEnabled: this.isFeatureEnabled('denied'),
        };
      });
      t.mock.method(NativeDriver.prototype, 'deleteSession', async () => {});
      const driver = new FlutterDriver({}, false);
      driver.relaxedSecurityEnabled = true;
      driver.allowInsecure = ['*:allowed'];
      driver.denyInsecure = ['*:denied'];
      await driver.createSession({alwaysMatch: {platformName}, firstMatch: [{}]});
      t.after(() => driver.deleteSession());
      assert.deepEqual(duringCreateSession, {
        relaxedSecurityEnabled: true,
        allowInsecure: ['*:allowed'],
        denyInsecure: ['*:denied'],
        allowedEnabled: true,
        deniedEnabled: false,
      });
      const proxy = driver._proxydriver;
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

  for (const [platformName, NativeDriver, nativeScope, feature] of [
    ['Android', AndroidUiautomator2Driver, 'uiautomator2', 'adb_listen_all_network'],
    ['iOS', XCUITestDriver, 'xcuitest', 'get_server_logs'],
  ] as const) {
    it(`applies explicit flutter: allowInsecure opt-in during ${platformName} startup when relaxed security is off`, async (t) => {
      const checkDuringStartup = async (allowInsecure: string[]) => {
        let enabledDuringCreateSession: boolean | undefined;
        const mockCreate = t.mock.method(
          NativeDriver.prototype,
          'createSession',
          async function (this: InstanceType<typeof NativeDriver>, w3cCaps: {alwaysMatch?: Record<string, unknown>}) {
            this.opts.automationName = w3cCaps?.alwaysMatch?.['appium:automationName'] as string;
            enabledDuringCreateSession = this.isFeatureEnabled(feature);
          },
        );
        const mockDelete = t.mock.method(NativeDriver.prototype, 'deleteSession', async () => {});
        const driver = new FlutterDriver({}, false);
        driver.relaxedSecurityEnabled = false;
        driver.allowInsecure = allowInsecure;
        driver.denyInsecure = [];
        try {
          await driver.createSession({
            alwaysMatch: {platformName, 'appium:automationName': 'Flutter'},
            firstMatch: [{}],
          });
          await driver.deleteSession();
        } finally {
          mockCreate.mock.restore();
          mockDelete.mock.restore();
        }
        return enabledDuringCreateSession;
      };

      assert.equal(await checkDuringStartup([]), false);
      assert.equal(await checkDuringStartup([`flutter:${feature}`]), true);
      // Appium scopes insecure entries against the outer Flutter automationName rather than the inner proxy name
      assert.equal(await checkDuringStartup([`${nativeScope}:${feature}`]), false);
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

    driver._proxyWebViewActive = true;
    (driver as unknown as {_currentContext: string})._currentContext = 'WEBVIEW_1';
    assert.ok(driver.getProxyAvoidList().length > 0);
    assert.equal(driver.canProxy(), true);
    assert.equal(driver.proxyActive(), true);
  });
});
