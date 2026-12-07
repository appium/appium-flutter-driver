import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {errors} from 'appium/driver.js';

import {
  driverShouldDoProxyCmd,
  FLUTTER_CONTEXT_NAME,
  getContexts,
  getCurrentContext,
  NATIVE_CONTEXT_NAME,
  setContext,
} from '../build/lib/commands/context.js';
import {clear, getText, setValue} from '../build/lib/commands/element.js';
import {click, longTap, performTouch, tap, tapEl} from '../build/lib/commands/gesture.js';
import {getScreenshot} from '../build/lib/commands/screen.js';
import {desiredCapConstraints} from '../build/lib/desired-caps.js';
import {FlutterDriver} from '../build/lib/driver.js';

function createGestureDriver(options: {desktopChromium?: object} = {}) {
  const calls: unknown[][] = [];
  const driver = {
    desktopChromium: options.desktopChromium,
    click,
    tapEl,
    tap,
    longTap,
    performTouch,
    async executeElementCommand(...args: unknown[]) {
      calls.push(args);
      return {ok: true};
    },
  } as unknown as FlutterDriver;
  return {driver, calls};
}

describe('Flutter gesture commands', () => {
  it('click and tapEl dispatch tap / longPress on mobile and scroll longClick on desktop Chromium', async () => {
    const mobile = createGestureDriver();
    await mobile.driver.click('el-1');
    await mobile.driver.tapEl('el-2', true);
    assert.deepEqual(mobile.calls, [
      ['tap', 'el-1'],
      ['longPress', 'el-2'],
    ]);

    const desktop = createGestureDriver({desktopChromium: {}});
    await desktop.driver.tapEl('el-3', false);
    await desktop.driver.tapEl('el-4', true);
    assert.deepEqual(desktop.calls, [
      ['tap', 'el-3'],
      ['scroll', 'el-4', {dx: 0, dy: 0, duration: 1_000_000, frequency: 60}],
    ]);
  });

  it('performTouch routes all supported touch gesture sequences and ignores unknown ones', async () => {
    const {driver, calls} = createGestureDriver();

    await driver.performTouch([
      {action: 'longPress', options: {element: 'e1'}},
      {action: 'wait', options: {ms: 750}},
      {action: 'release', options: {}},
    ]);
    await driver.performTouch([
      {action: 'press', options: {element: 'e2'}},
      {action: 'release', options: {}},
    ]);
    await driver.performTouch([
      {action: 'longPress', options: {element: 'e3'}},
      {action: 'release', options: {}},
    ]);
    await driver.performTouch([{action: 'tap', options: {element: 'e4'}}]);
    await driver.performTouch([{action: 'longPress', options: {element: 'e5'}}]);
    await driver.performTouch([{action: 'moveTo', options: {x: 1, y: 2}}]);

    assert.deepEqual(calls, [
      ['scroll', 'e1', {dx: 0, dy: 0, duration: 750_000, frequency: 30}],
      ['tap', 'e2'],
      ['scroll', 'e3', {dx: 0, dy: 0, duration: 10_000_000, frequency: 30}],
      ['tap', 'e4'],
      ['scroll', 'e5', {dx: 0, dy: 0, duration: 10_000_000, frequency: 30}],
    ]);
  });
});

describe('Flutter context switching and proxy routing', () => {
  it('getCurrentContext and getContexts combine native contexts with FLUTTER', async () => {
    const withoutProxy = {
      currentContext: FLUTTER_CONTEXT_NAME,
      proxydriver: null,
    } as unknown as FlutterDriver;
    assert.equal(await getCurrentContext.call(withoutProxy), FLUTTER_CONTEXT_NAME);
    assert.deepEqual(await getContexts.call(withoutProxy), [FLUTTER_CONTEXT_NAME]);

    const withProxy = {
      currentContext: NATIVE_CONTEXT_NAME,
      proxydriver: {
        getContexts: async () => [NATIVE_CONTEXT_NAME, 'WEBVIEW_1'],
      },
    } as unknown as FlutterDriver;
    assert.equal(await getCurrentContext.call(withProxy), NATIVE_CONTEXT_NAME);
    assert.deepEqual(await getContexts.call(withProxy), [NATIVE_CONTEXT_NAME, 'WEBVIEW_1', FLUTTER_CONTEXT_NAME]);
  });

  it('setContext switches downstream context, manages proxyWebViewActive, and rejects non-FLUTTER on Chromium', async () => {
    const downstreamCalls: string[] = [];
    const driver = {
      currentContext: FLUTTER_CONTEXT_NAME,
      proxyWebViewActive: false,
      proxydriver: {
        async setContext(ctx: string) {
          downstreamCalls.push(ctx);
        },
      },
    } as unknown as FlutterDriver;

    await setContext.call(driver, 'WEBVIEW_1');
    assert.equal(await getCurrentContext.call(driver), 'WEBVIEW_1');
    assert.equal(driver.proxyWebViewActive, true);

    await setContext.call(driver, FLUTTER_CONTEXT_NAME);
    assert.equal(await getCurrentContext.call(driver), FLUTTER_CONTEXT_NAME);
    assert.equal(driver.proxyWebViewActive, false);

    await setContext.call(driver, NATIVE_CONTEXT_NAME);
    assert.equal(await getCurrentContext.call(driver), NATIVE_CONTEXT_NAME);
    assert.equal(driver.proxyWebViewActive, false);

    assert.deepEqual(downstreamCalls, ['WEBVIEW_1', NATIVE_CONTEXT_NAME, NATIVE_CONTEXT_NAME]);

    // Desktop Chromium allows FLUTTER and rejects anything else
    const desktopDriver = {
      currentContext: FLUTTER_CONTEXT_NAME,
      proxyWebViewActive: false,
      desktopChromium: {},
      proxydriver: null,
    } as unknown as FlutterDriver;
    await setContext.call(desktopDriver, FLUTTER_CONTEXT_NAME);
    assert.equal(await getCurrentContext.call(desktopDriver), FLUTTER_CONTEXT_NAME);
    await assert.rejects(setContext.call(desktopDriver, NATIVE_CONTEXT_NAME), errors.UnsupportedOperationError);
    await assert.rejects(setContext.call(desktopDriver, 'WEBVIEW_1'), errors.UnsupportedOperationError);
  });

  it('driverShouldDoProxyCmd only proxies non-context commands outside FLUTTER context', () => {
    const driver = {
      currentContext: FLUTTER_CONTEXT_NAME,
      proxydriver: null as unknown,
    } as unknown as FlutterDriver;

    assert.equal(driverShouldDoProxyCmd.call(driver, 'findElement'), false);

    driver.proxydriver = {} as FlutterDriver['proxydriver'];
    assert.equal(driverShouldDoProxyCmd.call(driver, 'findElement'), false);

    (driver as unknown as {currentContext: string}).currentContext = NATIVE_CONTEXT_NAME;
    assert.equal(driverShouldDoProxyCmd.call(driver, 'getCurrentContext'), false);
    assert.equal(driverShouldDoProxyCmd.call(driver, 'setContext'), false);
    assert.equal(driverShouldDoProxyCmd.call(driver, 'getContexts'), false);
    assert.equal(driverShouldDoProxyCmd.call(driver, 'findElement'), true);
  });
});

describe('Flutter element and screenshot commands', () => {
  it('getText returns text, setValue clicks before entering joined text, and clear sends empty text', async () => {
    const events: unknown[][] = [];
    const driver = {
      async click(el: string) {
        events.push(['click', el]);
      },
      async executeElementCommand(cmd: string, el: string, args?: unknown) {
        events.push(['exec', cmd, el, args]);
        if (cmd === 'get_text') {
          return {text: 'hello flutter'};
        }
        return {};
      },
      setValue,
    } as unknown as FlutterDriver;

    assert.equal(await getText.call(driver, 'el-text'), 'hello flutter');
    await setValue.call(driver, 'abc', 'el-input');
    await setValue.call(driver, ['f', 'o', 'o'] as unknown as [string], 'el-input');
    await clear.call(driver, 'el-input');

    assert.deepEqual(events, [
      ['exec', 'get_text', 'el-text', undefined],
      ['click', 'el-input'],
      ['exec', 'enter_text', '', {text: 'abc'}],
      ['click', 'el-input'],
      ['exec', 'enter_text', '', {text: 'foo'}],
      ['click', 'el-input'],
      ['exec', 'enter_text', '', {text: ''}],
    ]);

    await assert.rejects(setValue.call(driver, 123 as unknown as string, 'el-input'), errors.InvalidArgumentError);
  });

  it('getScreenshot routes to desktop Chromium or Dart VM _flutter.screenshot', async (t) => {
    const screenshot = t.mock.fn(async () => 'chrome-png-b64');
    const desktopDriver = {desktopChromium: {screenshot}} as unknown as FlutterDriver;
    assert.equal(await getScreenshot.call(desktopDriver), 'chrome-png-b64');
    assert.equal(screenshot.mock.callCount(), 1);

    const call = t.mock.fn(async (method: string) => {
      assert.equal(method, '_flutter.screenshot');
      return {screenshot: 'vm-png-b64'};
    });
    const vmDriver = {socket: {call}} as unknown as FlutterDriver;
    assert.equal(await getScreenshot.call(vmDriver), 'vm-png-b64');
    assert.equal(call.mock.callCount(), 1);
  });
});

describe('Flutter desiredCapConstraints and driver validation', () => {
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
