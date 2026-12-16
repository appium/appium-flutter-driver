import type {AppiumLogger, W3CDriverCaps} from '@appium/types';

import type {IsolateSocket} from '../sessions/isolate_socket.js';
import type {LogMonitor} from '../sessions/log-monitor.js';
import type {DesktopChromium} from './chromium-browser.js';

/** The native driver (XCUITest, UiAutomator2) that a session proxies its native commands to. */
export interface NativeDriver {
  opts: Record<string, any>;
  relaxedSecurityEnabled: boolean;
  denyInsecure: string[];
  allowInsecure: string[];
  executeCommand(cmd: string, ...args: any[]): Promise<any>;
  installApp(appPath: string, opts?: any): Promise<any>;
  activateApp(appId: string): Promise<any>;
  terminateApp(appId: string): Promise<any>;
  back(): Promise<any>;
  getOrientation(): Promise<any>;
  setOrientation(orientation: any): Promise<any>;
  setContext(name: string): Promise<any>;
  getContexts(): Promise<any>;
  getClipboard(contentType?: any): Promise<any>;
  setClipboard(content: any, contentType?: any): Promise<any>;
  validateLocatorStrategy(strategy: string): any;
  deleteSession(sessionId?: string): Promise<any>;
}

/** What a platform needs from the driver that starts it. */
export interface PlatformHost {
  log: AppiumLogger;
  /** Whether the Appium server enables the insecure feature (`flutter:<name>`). */
  isFeatureEnabled(name: string): boolean;
}

/** What identifies the platform of a session in its capabilities. */
export interface PlatformCaps {
  platformName?: unknown;
  browserName?: unknown;
}

/** The commands that a session without a native driver cannot serve. */
export const COMMANDS_WITHOUT_NATIVE_DRIVER: readonly string[] = [
  'installApp',
  'activateApp',
  'terminateApp',
  'setOrientation',
];

/** How to find the Dart VM Service again. */
export interface ConnectOptions {
  /** Drop the device log lines of the previous app run before the lookup. */
  clearLog?: boolean;
  /** The isolate to prefer when the connection is replaced. */
  preferredIsolateId?: string | number;
}

/** A started session of a platform: the native driver and everything the platform keeps for the app. */
export interface PlatformSession {
  /** How the platform is called in messages. */
  readonly label: string;
  /** The driver that the native commands go to; null when the session has none (desktop). */
  readonly native: NativeDriver | null;
  /** The browser of a desktop Chromium session. */
  readonly browser?: DesktopChromium;
  /**
   * Whether the session is attached to a Dart VM Service only: no native driver, a fixed endpoint, and a
   * reconnect that keeps the old connection until the new one is up.
   */
  readonly vmOnly: boolean;
  /** The commands that the session cannot serve, because it has no native driver. */
  readonly unsupportedCommands: ReadonlySet<string>;
  /** Whether the native driver serves the WebView context requests itself, instead of a proxy of its own. */
  readonly servesWebViewItself: boolean;
  /** The device log monitor that finds the Dart VM Service URL, when the platform needs one. */
  logMonitor: LogMonitor | null;
  /** The Dart VM Service URL that the latest connection attempt used. */
  readonly vmServiceUrl: string | null;
  /** Connects to the Dart VM Service of the running app. */
  connect(options?: ConnectOptions): Promise<IsolateSocket>;
  /** Whether the native clipboard takes raw text instead of base64 for this `mobile: setClipboard` payload. */
  usesTextClipboard?(payload: {mode?: string; contentType?: string} | undefined): boolean;
  /** Launches the app with the arguments and the environment; only the platforms that can do it implement it. */
  launchApp?(appId: string, args?: string[], env?: Record<string, string>): Promise<void>;
  /** Releases what the platform holds: the log monitor, the port forwarding. */
  stop(): Promise<void>;
}

/** The outcome of starting a platform session. */
export interface StartedPlatform {
  session: PlatformSession;
  /** Capabilities to add to the ones that the session returns, such as the browser version. */
  resultCaps?: Record<string, unknown>;
  /** The connection to the Dart VM Service; null when the session starts without an app. */
  socket: IsolateSocket | null;
}

/** A platform the driver works on (Android, iOS, ...): everything that differs between them. */
export interface Platform {
  /** The lower-case `platformName` values that the platform serves, for the error of an unsupported one. */
  readonly platformNames: readonly string[];
  /** Whether the platform serves the session that these capabilities request. */
  matches(caps: PlatformCaps): boolean;
  /**
   * Starts the native driver session, and connects to the app when the capabilities name one.
   * @param w3cCaps The W3C capabilities for the native driver; the platform may adjust them (the VM service port).
   */
  start(host: PlatformHost, caps: Record<string, any>, w3cCaps: W3CDriverCaps): Promise<StartedPlatform>;
}
