import type {ExternalDriver} from '@appium/types';
import {errors} from 'appium/driver.js';

import type {Next} from '../types.js';
import {activateApp, launchApp} from './app.js';
import {withFlutter} from './call.js';
import type {CommandHost} from './host.js';
import {type Handler, table} from './table/index.js';

const FLUTTER_SCRIPT = /^\s*flutter\s*:(.+)/;
const ACTIVATE_APP_SCRIPT = /^\s*mobile\s*:\s*activateApp\s*$/;
const LAUNCH_APP_SCRIPT = /^\s*mobile\s*:\s*launchApp\s*$/;

/** The script commands as the plugin exposes them. */
export interface ExecuteCommands {
  execute(next: Next, driver: ExternalDriver, script: string, args?: unknown[]): Promise<unknown>;
  executeAsync(next: Next, driver: ExternalDriver, script: string, args?: unknown[]): Promise<unknown>;
}

/**
 * Serves `flutter:<command>` scripts in the `FLUTTER` context; `mobile: activateApp` and `mobile: launchApp` for
 * the app under test keep its pinned VM service port. Every other script goes on to the driver.
 */
export async function execute(
  this: CommandHost,
  next: Next,
  driver: ExternalDriver,
  script: string,
  args: unknown[] = [],
): Promise<unknown> {
  if (ACTIVATE_APP_SCRIPT.test(script)) {
    return await activateApp(this, next, driver, args);
  }
  if (LAUNCH_APP_SCRIPT.test(script)) {
    return await launchApp(this, next, driver, args);
  }
  const name = FLUTTER_SCRIPT.exec(script)?.[1].trim();
  if (name === undefined || !this._session) {
    return await next();
  }
  const handler = Object.hasOwn(table, name) ? table[name] : undefined;
  if (!handler && this._inFlutterContext) {
    throw new errors.UnsupportedOperationError(`Command not supported: "${script}"`);
  }
  // Outside the FLUTTER context this fails with a context error, for known and unknown commands alike
  return await withFlutter(this, driver, (ctx) => (handler as Handler)(ctx, args));
}
