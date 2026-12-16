import type {ExternalDriver} from '@appium/types';

import type {FlutterSession} from '../session.js';

/** What the command modules need from the plugin they are mixed into (`this` of every command). */
export interface CommandHost {
  _session?: FlutterSession;
  _inFlutterContext: boolean;
  /** The `appium:optionalIntentArguments` the app was started with, pinned port included. */
  _intentArguments?: string;
  /** The platform of the session; set only when it opted in. */
  _platform?: 'android' | 'ios';
  _appId(driver?: ExternalDriver): string | undefined;
  _activeSession(driver: ExternalDriver): Promise<FlutterSession>;
}
