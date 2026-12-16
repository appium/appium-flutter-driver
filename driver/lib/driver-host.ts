import type {Server} from 'node:net';

import type {AppiumLogger, DriverCaps} from '@appium/types';
import type {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import type {XCUITestDriver} from 'appium-xcuitest-driver';

import type {desiredCapConstraints} from './desired-caps.js';
import type {DesktopChromium} from './sessions/desktop-chromium.js';
import type {IsolateSocket} from './sessions/isolate_socket.js';
import type {LogMonitor} from './sessions/log-monitor.js';

/** The driver members that the session and command helpers use, documented on `FlutterDriver`. */
export interface FlutterDriverHost {
  log: AppiumLogger;
  opts: Record<string, any>;
  _internalCaps: DriverCaps<typeof desiredCapConstraints>;
  _socket: IsolateSocket | null;
  _proxydriver: XCUITestDriver | AndroidUiautomator2Driver | null;
  _desktopChromium?: DesktopChromium;
  _nativeDesktop: boolean;
  _currentContext: string;
  _proxyWebViewActive: boolean;
  _portForwardLocalPort: string | null;
  _localServer: Server | null;
  _connectedVmServiceUrl: string | null;
  _logmon: LogMonitor | null;
  relaxedSecurityEnabled: boolean;
  denyInsecure: string[];
  allowInsecure: string[];
  isFeatureEnabled(name: string): boolean;
  deleteSession(): Promise<void>;
  _executeElementCommand(
    command: string,
    elementBase64?: string,
    extraArgs?: object,
    replyTimeout?: number | null,
  ): Promise<any>;
  click(el: string): Promise<any>;
  setValue(text: string, el: string): Promise<void>;
  _executeGetVMCommand(): Promise<any>;
  _executeGetIsolateCommand(isolateId: string | number): Promise<any>;
}
