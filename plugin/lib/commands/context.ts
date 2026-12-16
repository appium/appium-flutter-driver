import type {ExternalDriver} from '@appium/types';
import {errors} from 'appium/driver.js';

import {FLUTTER_CAP, FLUTTER_CONTEXT, NATIVE_CONTEXT} from '../constants.js';
import {toW3cError} from '../error-mapping.js';
import type {Next} from '../types.js';
import type {CommandHost} from './host.js';

/** The context commands as the plugin exposes them. */
export interface ContextCommands {
  getContexts(next: Next): Promise<string[]>;
  getCurrentContext(next: Next): Promise<string>;
  setContext(next: Next, driver: ExternalDriver, name: string): Promise<unknown>;
}

/** Appends `FLUTTER` to the driver's contexts when the session opted in. */
export async function getContexts(this: CommandHost, next: Next): Promise<string[]> {
  const contexts = (await next()) as string[];
  return this._session ? [...contexts, FLUTTER_CONTEXT] : contexts;
}

/** Reports `FLUTTER` while that context is active. */
export async function getCurrentContext(this: CommandHost, next: Next): Promise<string> {
  return this._inFlutterContext ? FLUTTER_CONTEXT : await next();
}

/** Switches to or from `FLUTTER`; entering it connects to the app and puts the host driver in `NATIVE_APP`. */
export async function setContext(
  this: CommandHost,
  next: Next,
  driver: ExternalDriver,
  name: string,
): Promise<unknown> {
  if (name !== FLUTTER_CONTEXT) {
    const result = await next();
    this._inFlutterContext = false;
    return result;
  }
  const session = this._session;
  if (!session) {
    throw new errors.UnsupportedOperationError(
      `The ${FLUTTER_CONTEXT} context is only available when the session was created with '${FLUTTER_CAP}'`,
    );
  }
  // Connect before touching the host, so that a failure leaves the context as it was
  await session.ensureConnected(this._appId(driver)).catch((err) => {
    throw toW3cError(err);
  });
  // The host would reject the name; leave its webview, if any
  await driver.setContext?.(NATIVE_CONTEXT);
  this._inFlutterContext = true;
  return null;
}
