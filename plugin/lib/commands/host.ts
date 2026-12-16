import type {ExternalDriver} from '@appium/types';

import type {PlatformDevice} from '../platforms/platform.js';
import type {FlutterSession} from '../session.js';
import type {Logger} from '../types.js';

/** What the command modules need from the plugin they are mixed into (`this` of every command). */
export interface CommandHost {
  /** The plugin's log. */
  log: Logger;
  _session?: FlutterSession;
  _inFlutterContext: boolean;
  /** The device of the session; set only when it opted in. */
  _device?: PlatformDevice;
  _appId(driver?: ExternalDriver): string | undefined;
  _activeSession(driver: ExternalDriver): Promise<FlutterSession>;
}
