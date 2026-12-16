import type {ExternalDriver} from '@appium/types';
import {BasePlugin} from 'appium/plugin.js';

import {extractFlutterCaps, type FlutterOptions, type W3CCaps} from './capabilities.js';
import type {Next} from './types.js';

/** Adds a `FLUTTER` context to UiAutomator2 and XCUITest sessions; commands there go to the app's Flutter driver extension. */
export class FlutterPlugin extends BasePlugin {
  /** @internal Options of the session; set only when it opted in with `appium:flutter`. */
  _options?: FlutterOptions;

  /** Opts the session in when `appium:flutter` is set; otherwise passes through. */
  async createSession(next: Next, _driver: ExternalDriver, caps: W3CCaps): Promise<unknown> {
    const {options, caps: strippedCaps} = extractFlutterCaps(caps);
    if (!options) {
      return await next();
    }
    // next() reuses this very caps object, so patch it in place to keep the rest of the plugin chain running.
    Object.assign(caps, strippedCaps);
    const result = (await next()) as {value?: unknown; error?: Error};
    if (!result.error && Array.isArray(result.value)) {
      this._options = options;
    }
    return result;
  }

  /** Ends the plugin's part of the session, then the driver session. */
  async deleteSession(next: Next): Promise<unknown> {
    try {
      return await next();
    } finally {
      this._options = undefined;
    }
  }

  /** Ends the plugin's part of the session when the driver session dies. */
  async onUnexpectedShutdown(): Promise<void> {
    this._options = undefined;
  }
}
