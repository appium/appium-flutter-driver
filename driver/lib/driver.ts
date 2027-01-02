import type {
  DefaultCreateSessionResult,
  DriverCaps,
  InitialOpts,
  W3CDriverCaps,
  RouteMatcher,
  Orientation,
} from '@appium/types';
import {BaseDriver, errors, runWithCommandTimeout} from 'appium/driver.js';

import {driverShouldDoProxyCmd, FLUTTER_CONTEXT_NAME, NATIVE_CONTEXT_NAME} from './commands/context.js';
import {type Commands, commands, internalCommands} from './commands/index.js';
import {desiredCapConstraints} from './desired-caps.js';
import type {FlutterDriverHost} from './driver-host.js';
import type {NativeDriver, PlatformSession} from './platforms/platform.js';
import {reconnectAfterAppLaunch} from './sessions/app-launch.js';
import {prepareClipboardContent} from './sessions/clipboard-content.js';
import {createSession} from './sessions/session.js';
import type {FlutterTransport} from './transport.js';
import {errorMessage} from './util/index.js';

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
  const xpcText = isClipboardExecute && Boolean(this._platformSession?.usesTextClipboard?.(payload));
  if (isClipboardExecute && mobileMethod === 'setClipboard') {
    const content = prepareClipboardContent(payload?.content, payload?.contentType, xpcText);
    args[1] = [{...payload, content}, ...args[1].slice(1)];
  } else if (cmd === 'setClipboard') {
    args[0] = prepareClipboardContent(args[0], args[1]);
  }
  this.log.debug(`Executing proxied driver command '${cmd}'`);

  return runWithCommandTimeout(this, async () => {
    const result = await this._proxydriver?.executeCommand(cmd, ...args);
    return mobileMethod === 'getClipboard' && xpcText ? Buffer.from(result, 'utf8').toString('base64') : result;
  });
}

// Merged with an interface that types the commands (see the end of the file)
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export class FlutterDriver extends BaseDriver<FluttertDriverConstraints> implements FlutterDriverHost {
  public override locatorStrategies = [`key`, `css selector`];
  /** @internal The native driver (XCUITest or UiAutomator2) that the session proxies to. */
  public _proxydriver: NativeDriver | null = null;
  /** @internal The platform (Android, iOS) of the session: log monitor, port forwarding, app launch. */
  public _platformSession: PlatformSession | null;
  /** @internal A platform session still starting in createSession, so deleteSession can abort it. */
  public _startingSession: PlatformSession | null = null;
  /** @internal How the Flutter driver commands reach the app: through the Dart VM Service, or a browser. */
  public get _transport(): FlutterTransport | null {
    return this._platformSession?.transport ?? null;
  }
  /**
   * The Dart VM Service WebSocket URL (`ws://host:port/[auth-code]/ws`) that the driver connected to.
   * Automatic socket retries, even when exhausted, preserve this endpoint for external clients.
   * A failed explicit reconnect clears it unless the previous connection remains usable.
   * @internal
   */
  public _connectedVmServiceUrl: string | null;
  /** @internal The capabilities of the session. */
  public _internalCaps!: DriverCaps<FluttertDriverConstraints>; // set in createSession
  /** @internal Whether a WebView context handles the requests. */
  public _proxyWebViewActive = false;
  /** @internal The name of the current context. */
  public _currentContext = FLUTTER_CONTEXT_NAME;

  constructor(opts: Partial<InitialOpts>, shouldValidateCaps: boolean) {
    super(opts as InitialOpts, shouldValidateCaps);
    this._platformSession = null;
    this.desiredCapConstraints = desiredCapConstraints;
    this._connectedVmServiceUrl = null;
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

    this.log.info('Cleanup the platform session');
    const session = this._platformSession;
    const startingSession = this._startingSession;
    try {
      await session?.stop();
      if (startingSession && startingSession !== session) {
        await startingSession.stop();
      }
    } finally {
      this._startingSession = null;
      this._platformSession = null;
      this._connectedVmServiceUrl = null;

      if (this._proxydriver) {
        this.log.info('Deleting the proxy driver session.');
        try {
          await this._proxydriver.deleteSession(this.sessionId || undefined);
        } catch (e) {
          this.log.warn(errorMessage(e));
        }
        this._proxydriver = null;
      }
      await super.deleteSession();
    }
  }

  public async setUrl(url: string) {
    const session = this._platformSession;
    if (!session?.navigate) {
      throw new errors.UnsupportedOperationError(
        'URL navigation requires a desktop browser session in the FLUTTER context',
      );
    }
    await session.navigate(url);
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
    if (this._platformSession?.back) {
      return this._platformSession.back();
    }
    return await this._proxydriver?.back();
  }

  public async getOrientation(): Promise<string | null> {
    if (this._platformSession?.getOrientation) {
      return this._platformSession.getOrientation();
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
    const session = this._platformSession;
    if (session && !session.native) {
      if (mobileMethod || session.unsupportedCommands.has(cmd)) {
        throw new errors.UnsupportedOperationError(
          `${mobileMethod ? `mobile:${mobileMethod}` : cmd} is not supported in a ${session.label} session`,
        );
      }
      return super.executeCommand(cmd, ...args);
    }
    if (mobileMethod) {
      args[0] = `mobile: ${mobileMethod}`;
    }
    if (mobileMethod === 'activateApp' || mobileMethod === 'launchApp' || mobileMethod === 'startActivity') {
      const {skipAttachObservatoryUrl = false} = args[1]?.[0] ?? {};
      return await runWithCommandTimeout(this, async () => {
        const launch = async () => this._proxydriver?.executeCommand(cmd, ...args);
        return skipAttachObservatoryUrl
          ? launch()
          : reconnectAfterAppLaunch.call(this, launch, mobileMethod !== 'launchApp');
      });
    } else if (mobileMethod === 'terminateApp') {
      // to make the behavior as same as this.terminateApp
      return await runWithCommandTimeout(this, async () => await this._proxydriver?.executeCommand(cmd, ...args));
    } else if ([`setOrientation`, `getOrientation`, `back`].includes(cmd)) {
      // Use the same native driver methods in every mobile context.
      this.log.debug(`Executing FlutterDriver command '${cmd}'`);
      return await super.executeCommand(cmd, ...args);
    }
    const isClipboardExecute =
      cmd === 'execute' && this._proxydriver && (mobileMethod === 'getClipboard' || mobileMethod === 'setClipboard');
    if (isClipboardExecute || driverShouldDoProxyCmd.call(this, cmd)) {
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
    return this._proxyWebViewActive && !this._platformSession?.servesWebViewItself;
  }

  public override canProxy(): boolean {
    // As same as proxyActive, all request should got to each driver
    // so that they can handle http request properly
    return this._proxyWebViewActive;
  }
}

// Merged with the class: the signatures of the commands that are assigned to its prototype below
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export interface FlutterDriver extends Commands {
  /** @internal Sends a Flutter driver command for an element. */
  _executeElementCommand: FlutterDriverHost['_executeElementCommand'];
  /** @internal Fetches the VM metadata. */
  _executeGetVMCommand: FlutterDriverHost['_executeGetVMCommand'];
  /** @internal Fetches the isolate metadata. */
  _executeGetIsolateCommand: FlutterDriverHost['_executeGetIsolateCommand'];
}
Object.assign(FlutterDriver.prototype, commands, internalCommands);
