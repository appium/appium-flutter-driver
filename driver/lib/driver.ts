import type {Server} from 'node:net';

import type {DefaultCreateSessionResult, DriverCaps, W3CDriverCaps, RouteMatcher, Orientation} from '@appium/types';
import type {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import {XCUITestDriver} from 'appium-xcuitest-driver';
import {BaseDriver, errors, runWithCommandTimeout} from 'appium/driver.js';

import {getClipboard, setClipboard} from './commands/clipboard.js';
import {
  driverShouldDoProxyCmd,
  FLUTTER_CONTEXT_NAME,
  getContexts,
  getCurrentContext,
  NATIVE_CONTEXT_NAME,
  setContext,
} from './commands/context.js';
import {clear, click, getText, setValue} from './commands/element.js';
import {execute} from './commands/execute.js';
import {getScreenshot} from './commands/screen.js';
import {desiredCapConstraints} from './desired-caps.js';
import type {FlutterDriverHost} from './driver-host.js';
import {log as logger} from './logger.js';
import {normalizePlatformName, PLATFORM} from './platform.js';
import {reconnectAfterAppLaunch} from './sessions/app-launch.js';
import {prepareClipboardContent} from './sessions/clipboard-content.js';
import type {DesktopChromium} from './sessions/desktop-chromium.js';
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
    normalizePlatformName(this._internalCaps.platformName) === 'ios' &&
    [undefined, 'plaintext', 'url'].includes(payload.contentType);
  if (isClipboardExecute && mobileMethod === 'setClipboard') {
    const content = prepareClipboardContent(payload?.content, payload?.contentType, xpcText);
    args[1] = [{...payload, content}, ...args[1].slice(1)];
  } else if (cmd === 'setClipboard') {
    args[0] = prepareClipboardContent(args[0], args[1]);
  }
  logger.debug(`Executing proxied driver command '${cmd}'`);

  return runWithCommandTimeout(this, async () => {
    const result = await this._proxydriver?.executeCommand(cmd, ...args);
    return mobileMethod === 'getClipboard' && xpcText ? Buffer.from(result, 'utf8').toString('base64') : result;
  });
}

const desktopUnsupportedCommands = new Set(['installApp', 'activateApp', 'terminateApp', 'setOrientation']);
const vmOnlyUnsupportedCommands = new Set(['back', 'getOrientation', 'getClipboard', 'setClipboard']);

class FlutterDriver extends BaseDriver<FluttertDriverConstraints> implements FlutterDriverHost {
  /** @internal VM-only desktop attach without a proxy driver. Exclusive with `_desktopChromium`; reset on deletion. */
  public _nativeDesktop = false;
  /** @internal The connection to the Dart VM Service. */
  public _socket: IsolateSocket | null;
  public override locatorStrategies = [`key`, `css selector`];
  /** @internal The native driver (XCUITest or UiAutomator2) that the session proxies to. */
  public _proxydriver: XCUITestDriver | AndroidUiautomator2Driver | null;
  /** @internal The browser of a desktop session. */
  public _desktopChromium?: DesktopChromium;
  /** @internal The local port of the Android port forward, removed on deletion. */
  public _portForwardLocalPort: string | null;
  /** @internal The local server that forwards the Dart VM Service of an iOS device. */
  public _localServer: Server | null;
  /**
   * The Dart VM Service WebSocket URL (`ws://host:port/[auth-code]/ws`) that the driver connected to.
   * `flutter:getVMServiceUrl` returns it, so a client can attach to the same VM Service.
   * @internal
   */
  public _connectedVmServiceUrl: string | null;
  /** @internal The capabilities of the session. */
  public _internalCaps: DriverCaps<FluttertDriverConstraints>;
  /** @internal Whether a WebView context handles the requests. */
  public _proxyWebViewActive = false;
  /** @internal The monitor of the device log that finds the Dart VM Service URL. */
  public _logmon: LogMonitor | null;
  /** @internal The name of the current context. */
  public _currentContext = FLUTTER_CONTEXT_NAME;

  /** @internal Sends a Flutter driver command for an element. */
  public _executeElementCommand = executeElementCommand;
  /** @internal Fetches the VM metadata. */
  public _executeGetVMCommand = executeGetVMCommand;
  /** @internal Fetches the isolate metadata. */
  public _executeGetIsolateCommand = executeGetIsolateCommand;

  public execute = execute;
  public executeAsync = execute;

  public click = click;
  public getText = getText;
  public setValue = setValue;
  public clear = clear;
  public getScreenshot = getScreenshot;

  public getContexts = getContexts;
  public getCurrentContext = getCurrentContext;
  public setContext = setContext;

  public getClipboard = getClipboard;
  public setClipboard = setClipboard;

  private driverShouldDoProxyCmd = driverShouldDoProxyCmd;

  constructor(opts, shouldValidateCaps: boolean) {
    super(opts, shouldValidateCaps);
    this._socket = null;
    this._logmon = null;
    this.desiredCapConstraints = desiredCapConstraints;

    // Used to keep the port for port forward to clear the pair.
    this._portForwardLocalPort = null;
    this._connectedVmServiceUrl = null;

    // Used for iOS to end the local server to proxy the request.
    this._localServer = null;
  }

  /**
   * Start a Flutter session using Appium 4's single W3C capabilities object.
   * @param w3cCaps Client capabilities. Native launch options are added to a separate copy.
   * @returns The session ID and negotiated capabilities.
   */
  public override async createSession(
    w3cCaps: W3CDriverCaps,
  ): Promise<DefaultCreateSessionResult<FluttertDriverConstraints>> {
    const [sessionId, caps] = await super.createSession(w3cCaps);
    this._internalCaps = caps;
    return createSession.call(this, sessionId, caps, structuredClone(w3cCaps));
  }

  public override async deleteSession() {
    this.log.info(`Deleting Flutter Driver session`);

    this._logmon?.stop();
    this._logmon = null;
    this._proxydriver?.eventEmitter?.removeAllListeners('syslogStarted');

    this.log.info('Cleanup the port forward');
    switch (normalizePlatformName(this._internalCaps.platformName)) {
      case PLATFORM.IOS:
        this._localServer?.close();
        this._localServer = null;
        break;
      case PLATFORM.ANDROID:
        if (this._portForwardLocalPort) {
          if (this._proxydriver) {
            // The forward may be gone already (the device went offline, adb was restarted).
            // That must not keep the proxy session below from being deleted.
            try {
              await (this._proxydriver as AndroidUiautomator2Driver).adb?.removePortForward(this._portForwardLocalPort);
            } catch (e) {
              this.log.warn(`Could not remove the port forward for ${this._portForwardLocalPort}: ${e.message}`);
            }
          }
        }
        break;
    }

    if (this._nativeDesktop) {
      detachNativeDesktop.call(this);
    }
    this._connectedVmServiceUrl = null;

    if (this._proxydriver) {
      this.log.info('Deleting the proxy driver session.');
      try {
        await this._proxydriver.deleteSession(this.sessionId || undefined);
      } catch (e) {
        this.log.warn(e.message);
      }
      this._proxydriver = null;
    }

    try {
      await this._desktopChromium?.stop();
    } finally {
      this._desktopChromium = undefined;
      await super.deleteSession();
    }
  }

  public async setUrl(url: string) {
    if (!this._desktopChromium) {
      throw new errors.UnsupportedOperationError(
        'URL navigation requires a desktop browser session in the FLUTTER context',
      );
    }
    await this._desktopChromium.navigate(url);
  }

  public async installApp(appPath: string, opts = {}) {
    await this._proxydriver?.installApp(appPath, opts);
  }

  public async activateApp(appId: string) {
    await reconnectAfterAppLaunch.bind(this)(async () => {
      await this._proxydriver?.activateApp(appId);
    }, true);
  }

  public async terminateApp(appId: string) {
    return await this._proxydriver?.terminateApp(appId);
  }

  public async back() {
    if (this._desktopChromium) {
      return this._desktopChromium.back();
    }
    return await this._proxydriver?.back();
  }

  public async getOrientation(): Promise<string | null> {
    if (this._desktopChromium) {
      return this._desktopChromium.getOrientation();
    }
    return this._proxydriver?.getOrientation() ?? null;
  }

  public async setOrientation(orientation: string) {
    return this._proxydriver!.setOrientation(orientation as Orientation);
  }

  public override validateLocatorStrategy(strategy: string) {
    // @todo refactor DRY
    if (this._currentContext === `NATIVE_APP`) {
      return this._proxydriver?.validateLocatorStrategy(strategy);
    }
    super.validateLocatorStrategy(strategy, false);
  }

  public async proxyCommand(url: string, method: string, body = null) {
    // @ts-expect-error this exist in xcuitestdriver or uia2 driver
    const result = await this._proxydriver?.proxyCommand(url, method, body);
    return result;
  }

  public override async executeCommand(cmd: string, ...args: any[]) {
    const mobileMethod = getMobileMethodName(cmd, args[0]);
    if (this._nativeDesktop || this._desktopChromium) {
      if (
        mobileMethod ||
        desktopUnsupportedCommands.has(cmd) ||
        (this._nativeDesktop && vmOnlyUnsupportedCommands.has(cmd))
      ) {
        const mode = this._nativeDesktop ? 'VM-only native desktop' : 'desktop Chromium';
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
      return await runWithCommandTimeout(this, async () => {
        if (skipAttachObservatoryUrl) {
          await this._proxydriver?.executeCommand(cmd, ...args);
          return;
        }
        await reconnectAfterAppLaunch.bind(this)(async () => {
          await this._proxydriver?.executeCommand(cmd, ...args);
        }, mobileMethod === 'activateApp');
      });
    } else if (mobileMethod === 'terminateApp') {
      // to make the behavior as same as this.terminateApp
      return await runWithCommandTimeout(this, async () => await this._proxydriver?.executeCommand(cmd, ...args));
    } else if ([`setOrientation`, `getOrientation`, `back`].includes(cmd)) {
      // Use the same native driver methods in every mobile context.
      logger.debug(`Executing FlutterDriver command '${cmd}'`);
      return await super.executeCommand(cmd, ...args);
    }
    const isClipboardExecute =
      cmd === 'execute' && this._proxydriver && (mobileMethod === 'getClipboard' || mobileMethod === 'setClipboard');
    if (isClipboardExecute || this.driverShouldDoProxyCmd(cmd)) {
      return executeProxiedCommand.call(this, cmd, args, mobileMethod, Boolean(isClipboardExecute));
    }
    return super.executeCommand(cmd, ...args);
  }

  public override getProxyAvoidList(): RouteMatcher[] {
    if ([FLUTTER_CONTEXT_NAME, NATIVE_CONTEXT_NAME].includes(this._currentContext)) {
      return [];
    }

    return WEBVIEW_NO_PROXY;
  }

  public override proxyActive(): boolean {
    // In WebView context, all request should got to each driver
    // so that they can handle http request properly.
    // On iOS, WebView context is handled by XCUITest driver while Android is by chromedriver.
    // It means XCUITest driver should keep the XCUITest driver as a proxy,
    // while UIAutomator2 driver should proxy to chromedriver instead of UIA2 proxy.
    return this._proxyWebViewActive && this._proxydriver?.constructor.name !== XCUITestDriver.name;
  }

  public override canProxy(): boolean {
    // As same as proxyActive, all request should got to each driver
    // so that they can handle http request properly
    return this._proxyWebViewActive;
  }
}

export {FlutterDriver};
