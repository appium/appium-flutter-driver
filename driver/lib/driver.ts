import type {Server} from 'node:net';

import type {
  DefaultCreateSessionResult,
  DriverCaps,
  DriverData,
  W3CDriverCaps,
  RouteMatcher,
  Orientation,
} from '@appium/types';
import type {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import {XCUITestDriver} from 'appium-xcuitest-driver';
import {BaseDriver, errors} from 'appium/driver.js';
// @ts-ignore: no 'errors' export module
import _ from 'lodash';

import {getClipboard, setClipboard, prepareClipboardContent} from './commands/clipboard.js';
import {
  driverShouldDoProxyCmd,
  FLUTTER_CONTEXT_NAME,
  getContexts,
  getCurrentContext,
  NATIVE_CONTEXT_NAME,
  setContext,
} from './commands/context.js';
import {clear, getText, setValue} from './commands/element.js';
import {execute} from './commands/execute.js';
import {click, longTap, performTouch, tap, tapEl} from './commands/gesture.js';
import {getScreenshot} from './commands/screen.js';
import {desiredCapConstraints} from './desired-caps.js';
import {log as logger} from './logger.js';
import {PLATFORM} from './platform.js';
import {reconnectAfterAppLaunch} from './sessions/app-launch.js';
import {DesktopChromium} from './sessions/desktop-chromium.js';
import type {IsolateSocket} from './sessions/isolate_socket.js';
import type {LogMonitor} from './sessions/log-monitor.js';
import {detachNativeDesktop} from './sessions/native-desktop.js';
import {executeElementCommand, executeGetVMCommand, executeGetIsolateCommand} from './sessions/observatory.js';
import {createSession} from './sessions/session.js';

type FluttertDriverConstraints = typeof desiredCapConstraints;
// Need to not proxy in WebView context
const WEBVIEW_NO_PROXY = [
  [`GET`, new RegExp(`^/session/[^/]+/appium`)],
  [`GET`, new RegExp(`^/session/[^/]+/context`)],
  [`GET`, new RegExp(`^/session/[^/]+/element/[^/]+/rect`)],
  [`GET`, new RegExp(`^/session/[^/]+/log/types$`)],
  [`GET`, new RegExp(`^/session/[^/]+/orientation`)],
  [`POST`, new RegExp(`^/session/[^/]+/appium`)],
  [`POST`, new RegExp(`^/session/[^/]+/context`)],
  [`POST`, new RegExp(`^/session/[^/]+/log$`)],
  [`POST`, new RegExp(`^/session/[^/]+/orientation`)],
  [`POST`, new RegExp(`^/session/[^/]+/touch/multi/perform`)],
  [`POST`, new RegExp(`^/session/[^/]+/touch/perform`)],
] as RouteMatcher[];

function getMobileMethodName(command: string, script: unknown): string | undefined {
  if ((command !== 'execute' && command !== 'executeAsync') || typeof script !== 'string') {
    return undefined;
  }
  return /^\s*mobile\s*:\s*([a-zA-Z]\w*)\s*$/.exec(script)?.[1];
}

async function executeProxiedCommand(
  this: FlutterDriver,
  cmd: string,
  args: any[],
  mobileMethod: string | undefined,
  isClipboardExecute: boolean,
) {
  const payload = isClipboardExecute ? args[1]?.[0] : undefined;
  // XCUITest's RemoteXPC pasteboard uses raw strings for text and URLs.
  const xpcText =
    payload?.mode === 'xpc' &&
    _.toLower(this.internalCaps.platformName) === 'ios' &&
    [undefined, 'plaintext', 'url'].includes(payload.contentType);
  if (isClipboardExecute && mobileMethod === 'setClipboard') {
    const content = prepareClipboardContent(payload?.content, payload?.contentType, xpcText);
    args[1] = [{...payload, content}, ...args[1].slice(1)];
  } else if (cmd === 'setClipboard') {
    args[0] = prepareClipboardContent(args[0], args[1]);
  }
  logger.debug(`Executing proxied driver command '${cmd}'`);

  // There are 2 CommandTimeout (FlutterDriver and proxy)
  // Only FlutterDriver CommandTimeout is used; Proxy is disabled
  // All proxy commands needs to reset the FlutterDriver CommandTimeout
  // Here we manually reset the FlutterDriver CommandTimeout for commands that goes to proxy.
  await this.clearNewCommandTimeout();
  try {
    const result = await this.proxydriver?.executeCommand(cmd, ...args);
    return mobileMethod === 'getClipboard' && xpcText ? Buffer.from(result, 'utf8').toString('base64') : result;
  } finally {
    await this.startNewCommandTimeout();
  }
}

const desktopUnsupportedCommands = new Set(['installApp', 'activateApp', 'terminateApp', 'setOrientation']);
const vmOnlyUnsupportedCommands = new Set(['back', 'getOrientation', 'getClipboard', 'setClipboard']);

class FlutterDriver extends BaseDriver<FluttertDriverConstraints> {
  /** VM-only desktop attach without a proxy driver. Mutually exclusive with desktopChromium and reset on deletion. */
  public nativeDesktop = false;
  public socket: IsolateSocket | null;
  public locatorStrategies = [`key`, `css selector`];
  public proxydriver: XCUITestDriver | AndroidUiautomator2Driver | null;
  public desktopChromium?: DesktopChromium;
  public device: any;

  public portForwardLocalPort: string | null;
  public localServer: Server | null;
  // The observatory WS URL (ws://host:port/[auth-code]/ws) the driver discovered, forwarded, and
  // connected to. Exposed via the `flutter:getVMServiceUrl` command so an external client (e.g. a
  // test harness wanting its own Dart VM Service connection for `evaluate` / service extensions) can
  // attach to the same VM Service instead of trying to rediscover or pin the port itself.
  public connectedVmServiceUrl: string | null;

  // Used to keep the capabilities internally
  public internalCaps: DriverCaps<FluttertDriverConstraints>;

  public receiveAsyncResponse: (...args: any[]) => Promise<any>;

  // to handle WebView context
  public proxyWebViewActive = false;

  // session
  public executeElementCommand = executeElementCommand;
  public executeGetVMCommand = executeGetVMCommand;
  public executeGetIsolateCommand = executeGetIsolateCommand;
  public execute = execute;
  public executeAsync = execute;

  // element
  public getText = getText;
  public setValue = setValue;
  public clear = clear;
  public getScreenshot = getScreenshot;

  // gesture
  public click = click;
  public longTap = longTap;
  public tapEl = tapEl;
  public tap = tap;
  public performTouch = performTouch;

  // context

  public getContexts = getContexts;
  // content
  public getClipboard = getClipboard;
  public setClipboard = setClipboard;

  public getCurrentContext = getCurrentContext;
  public setContext = setContext;
  protected _logmon: LogMonitor | null;
  protected currentContext = FLUTTER_CONTEXT_NAME;
  private driverShouldDoProxyCmd = driverShouldDoProxyCmd;

  constructor(opts, shouldValidateCaps: boolean) {
    super(opts, shouldValidateCaps);
    this.socket = null;
    this.device = null;
    this._logmon = null;
    this.desiredCapConstraints = desiredCapConstraints;

    // Used to keep the port for port forward to clear the pair.
    this.portForwardLocalPort = null;
    this.connectedVmServiceUrl = null;

    // Used for iOS to end the local server to proxy the request.
    this.localServer = null;
  }

  public async createSession(...args): Promise<DefaultCreateSessionResult<FluttertDriverConstraints>> {
    const [sessionId, caps] = await super.createSession(
      ...(JSON.parse(JSON.stringify(args)) as [W3CDriverCaps, W3CDriverCaps, W3CDriverCaps, DriverData[]]),
    );
    this.internalCaps = caps;
    return createSession.bind(this)(sessionId, caps, ...JSON.parse(JSON.stringify(args)));
  }

  public async deleteSession() {
    this.log.info(`Deleting Flutter Driver session`);

    this._logmon?.stop();
    this._logmon = null;
    this.proxydriver?.eventEmitter?.removeAllListeners('syslogStarted');

    this.log.info('Cleanup the port forward');
    switch (_.toLower(this.internalCaps.platformName)) {
      case PLATFORM.IOS:
        this.localServer?.close();
        this.localServer = null;
        break;
      case PLATFORM.ANDROID:
        if (this.portForwardLocalPort) {
          if (this.proxydriver) {
            // The forward may be gone already (the device went offline, adb was restarted).
            // That must not keep the proxy session below from being deleted.
            try {
              await (this.proxydriver as AndroidUiautomator2Driver).adb?.removePortForward(this.portForwardLocalPort);
            } catch (e) {
              this.log.warn(`Could not remove the port forward for ${this.portForwardLocalPort}: ${e.message}`);
            }
          }
        }
        break;
    }

    if (this.nativeDesktop) {
      detachNativeDesktop.call(this);
    }
    this.connectedVmServiceUrl = null;

    if (this.proxydriver) {
      this.log.info('Deleting the proxy driver session.');
      try {
        await this.proxydriver.deleteSession(this.sessionId || undefined);
      } catch (e) {
        this.log.warn(e.message);
      }
      this.proxydriver = null;
    }

    try {
      await this.desktopChromium?.stop();
    } finally {
      this.desktopChromium = undefined;
      await super.deleteSession();
    }
  }

  public async setUrl(url: string) {
    if (!this.desktopChromium) {
      throw new errors.UnsupportedOperationError(
        'URL navigation requires a desktop browser session in the FLUTTER context',
      );
    }
    await this.desktopChromium.navigate(url);
  }

  public async installApp(appPath: string, opts = {}) {
    // @ts-expect-error this exist in xcuitestdriver or uia2 driver
    await this.proxydriver?.installApp(appPath, opts);
  }

  public async activateApp(appId: string) {
    await reconnectAfterAppLaunch.bind(this)(async () => {
      // @ts-expect-error this exist in xcuitestdriver or uia2 driver
      await this.proxydriver?.activateApp(appId);
    }, true);
  }

  public async terminateApp(appId: string) {
    // @ts-expect-error this exist in xcuitestdriver or uia2 driver
    return await this.proxydriver?.terminateApp(appId);
  }

  public async back() {
    if (this.desktopChromium) {
      return this.desktopChromium.back();
    }
    // @ts-expect-error this exist in xcuitestdriver or uia2 driver
    return await this.proxydriver?.back();
  }

  public async getOrientation(): Promise<string | null> {
    if (this.desktopChromium) {
      return this.desktopChromium.getOrientation();
    }
    if (!this.proxydriver) {
      return null;
    }
    switch (_.toLower(this.internalCaps.platformName)) {
      case PLATFORM.IOS:
        return await (this.proxydriver as XCUITestDriver).proxyCommand('/orientation', 'GET');
      default:
        return await (this.proxydriver as AndroidUiautomator2Driver).getOrientation();
    }
  }

  public async setOrientation(orientation: string) {
    switch (_.toLower(this.internalCaps.platformName)) {
      case PLATFORM.IOS:
        return await (this.proxydriver as XCUITestDriver).proxyCommand('/orientation', 'POST', {
          orientation,
        });
      default:
        return await (this.proxydriver as AndroidUiautomator2Driver).setOrientation(orientation as Orientation);
    }
  }

  public validateLocatorStrategy(strategy: string) {
    // @todo refactor DRY
    if (this.currentContext === `NATIVE_APP`) {
      return this.proxydriver?.validateLocatorStrategy(strategy);
    }
    super.validateLocatorStrategy(strategy, false);
  }

  validateDesiredCaps(caps: DriverCaps<FluttertDriverConstraints>): caps is DriverCaps<FluttertDriverConstraints> {
    // check with the base class, and return if it fails
    const res = super.validateDesiredCaps(caps);
    if (!res) {
      return res;
    }

    // finally, return true since the superclass check passed, as did this
    return true;
  }

  public async proxyCommand(url: string, method: string, body = null) {
    // @ts-expect-error this exist in xcuitestdriver or uia2 driver
    const result = await this.proxydriver?.proxyCommand(url, method, body);
    return result;
  }

  public async executeCommand(cmd: string, ...args: any[]) {
    const mobileMethod = getMobileMethodName(cmd, args[0]);
    if (this.nativeDesktop || this.desktopChromium) {
      if (
        mobileMethod ||
        desktopUnsupportedCommands.has(cmd) ||
        (this.nativeDesktop && vmOnlyUnsupportedCommands.has(cmd))
      ) {
        const mode = this.nativeDesktop ? 'VM-only native desktop' : 'desktop Chromium';
        throw new errors.UnsupportedOperationError(
          `${mobileMethod ? `mobile:${mobileMethod}` : cmd} is not supported in a ${mode} session`,
        );
      }
      return super.executeCommand(cmd, ...args);
    }
    if (mobileMethod) {
      args[0] = `mobile: ${mobileMethod}`;
    }
    if (mobileMethod === 'activateApp' || mobileMethod === 'launchApp') {
      const {skipAttachObservatoryUrl = false} = args[1]?.[0] ?? {};
      // This bypasses BaseDriver.executeCommand, so pause the FlutterDriver CommandTimeout here:
      // the reconnect can wait for the observatory URL much longer than newCommandTimeout.
      await this.clearNewCommandTimeout();
      try {
        if (skipAttachObservatoryUrl) {
          await this.proxydriver?.executeCommand(cmd, ...args);
          return;
        }
        await reconnectAfterAppLaunch.bind(this)(async () => {
          await this.proxydriver?.executeCommand(cmd, ...args);
        }, mobileMethod === 'activateApp');
        return;
      } finally {
        await this.startNewCommandTimeout();
      }
    } else if (mobileMethod === 'terminateApp') {
      // to make the behavior as same as this.terminateApp
      return await this.proxydriver?.executeCommand(cmd, ...args);
    } else if (cmd === `receiveAsyncResponse`) {
      // TODO: Remove 'receiveAsyncResponse' as legacy behavior.
      // Dependent UIA2/XCUITest drivers should not have this method for now.
      logger.debug(`Executing FlutterDriver response '${cmd}'`);
      return await this.receiveAsyncResponse(...args);
    } else if ([`setOrientation`, `getOrientation`, `back`].includes(cmd)) {
      // The `setOrientation` and `getOrientation` commands are handled differently
      // for iOS and Android platforms. These commands are deferred to the base driver's
      // implementation (`super.executeCommand`) to ensure compatibility with both platforms
      // and to leverage the platform-specific logic already implemented in the base driver.
      logger.debug(`Executing FlutterDriver command '${cmd}'`);
      return await super.executeCommand(cmd, ...args);
    }
    const isClipboardExecute =
      cmd === 'execute' && this.proxydriver && (mobileMethod === 'getClipboard' || mobileMethod === 'setClipboard');
    if (isClipboardExecute || this.driverShouldDoProxyCmd(cmd)) {
      return executeProxiedCommand.call(this, cmd, args, mobileMethod, Boolean(isClipboardExecute));
    }
    return super.executeCommand(cmd, ...args);
  }

  public getProxyAvoidList(): RouteMatcher[] {
    if ([FLUTTER_CONTEXT_NAME, NATIVE_CONTEXT_NAME].includes(this.currentContext)) {
      return [];
    }

    return WEBVIEW_NO_PROXY;
  }

  public proxyActive(): boolean {
    // In WebView context, all request should got to each driver
    // so that they can handle http request properly.
    // On iOS, WebView context is handled by XCUITest driver while Android is by chromedriver.
    // It means XCUITest driver should keep the XCUITest driver as a proxy,
    // while UIAutomator2 driver should proxy to chromedriver instead of UIA2 proxy.
    return this.proxyWebViewActive && this.proxydriver?.constructor.name !== XCUITestDriver.name;
  }

  public canProxy(): boolean {
    // As same as proxyActive, all request should got to each driver
    // so that they can handle http request properly
    return this.proxyWebViewActive;
  }
}

export {FlutterDriver};
