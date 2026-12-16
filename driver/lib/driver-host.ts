import type {AppiumLogger, DriverCaps} from '@appium/types';

import type {desiredCapConstraints} from './desired-caps.js';
import type {DesktopChromium} from './platforms/chromium-browser.js';
import type {NativeDriver, PlatformSession} from './platforms/platform.js';
import type {IsolateSocket} from './sessions/isolate_socket.js';

/** The driver members that the session and command helpers use, documented on `FlutterDriver`. */
export interface FlutterDriverHost {
  log: AppiumLogger;
  opts: Record<string, any>;
  _internalCaps: DriverCaps<typeof desiredCapConstraints>;
  _socket: IsolateSocket | null;
  _platformSession: PlatformSession | null;
  _proxydriver: NativeDriver | null;
  readonly _desktopChromium?: DesktopChromium;
  readonly _nativeDesktop: boolean;
  _currentContext: string;
  _proxyWebViewActive: boolean;
  _connectedVmServiceUrl: string | null;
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
