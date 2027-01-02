import type {AppiumLogger, DriverCaps} from '@appium/types';

import type {desiredCapConstraints} from './desired-caps.js';
import type {NativeDriver, PlatformSession} from './platforms/platform.js';
import type {FlutterTransport} from './transport.js';

/** The driver members that the session and command helpers use, documented on `FlutterDriver`. */
export interface FlutterDriverHost {
  log: AppiumLogger;
  opts: Record<string, any>;
  _internalCaps: DriverCaps<typeof desiredCapConstraints>;
  _startingSession?: PlatformSession | null;
  _platformSession: PlatformSession | null;
  _proxydriver: NativeDriver | null;
  readonly _transport: FlutterTransport | null;
  _currentContext: string;
  _proxyWebViewActive: boolean;
  _connectedVmServiceUrl: string | null;
  relaxedSecurityEnabled: boolean;
  denyInsecure: string[];
  allowInsecure: string[];
  implicitWaitMs: number | null;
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
