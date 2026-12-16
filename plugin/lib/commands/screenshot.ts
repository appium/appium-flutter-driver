import type {ExternalDriver} from '@appium/types';

import {DriverCommandError, VmRpcError} from '../errors.js';
import type {Next} from '../types.js';
import {withFlutter} from './call.js';
import type {CommandHost} from './host.js';

/** `ScreenshotFormat.png` of flutter_driver. */
const PNG_FORMAT = '4';

/** The screenshot command as the plugin exposes it. */
export interface ScreenshotCommands {
  getScreenshot(next: Next, driver: ExternalDriver): Promise<string>;
}

/**
 * Screenshot of the Flutter view as base64 PNG in the `FLUTTER` context; other contexts use the driver's.
 * The driver extension renders it in the framework, which also works with Impeller.
 */
export async function getScreenshot(this: CommandHost, next: Next, driver: ExternalDriver): Promise<string> {
  if (!this._session || !this._inFlutterContext) {
    return await next();
  }
  return await withFlutter(this, driver, async (ctx) => {
    try {
      const response = await ctx.command('screenshot', {args: {format: PNG_FORMAT}});
      if (typeof response?.data === 'string') {
        return response.data;
      }
    } catch (err) {
      if (!(err instanceof DriverCommandError || err instanceof VmRpcError)) {
        throw err;
      }
    }
    // Flutter versions without the driver command
    return (await ctx.session.call<{screenshot: string}>('_flutter.screenshot')).screenshot;
  });
}
