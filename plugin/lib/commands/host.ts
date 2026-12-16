import type {ExternalDriver} from '@appium/types';

import type {FlutterOptions} from '../capabilities.js';
import type {FlutterSession} from '../session.js';

/** What the command modules need from the plugin they are mixed into (`this` of every command). */
export interface CommandHost {
  _options?: FlutterOptions;
  _session?: FlutterSession;
  _inFlutterContext: boolean;
  _appId(driver?: ExternalDriver): string | undefined;
  _activeSession(driver: ExternalDriver): Promise<FlutterSession>;
}
