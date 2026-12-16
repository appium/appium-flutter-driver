import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {log} from '../logger.js';

export const FLUTTER_CONTEXT_NAME = `FLUTTER`;
export const NATIVE_CONTEXT_NAME = `NATIVE_APP`;

export const getCurrentContext = async function (this: FlutterDriverHost): Promise<string> {
  return this._currentContext;
};

export const setContext = async function (this: FlutterDriverHost, context: string) {
  if ((this._desktopChromium || this._nativeDesktop) && context !== FLUTTER_CONTEXT_NAME) {
    throw new errors.UnsupportedOperationError('Desktop sessions only support the FLUTTER context');
  }
  if ([FLUTTER_CONTEXT_NAME, NATIVE_CONTEXT_NAME].includes(context)) {
    this._proxyWebViewActive = false;
    // Set 'native context' when flutter driver sets the context to FLUTTER_CONTEXT_NAME
    if (this._proxydriver) {
      log.debug(`Setting downstream drier context to '${NATIVE_CONTEXT_NAME}' in context '${context}'.`);
      await this._proxydriver.setContext(NATIVE_CONTEXT_NAME);
    }
  } else {
    // this case may be 'webview'
    if (this._proxydriver) {
      log.debug(`Setting downstream drier context to '${context}'.`);
      await this._proxydriver.setContext(context);
      this._proxyWebViewActive = true;
    }
  }
  this._currentContext = context;
  if (context === FLUTTER_CONTEXT_NAME) {
    log.debug(`Downstream driver context is set as 'NATIVE_APP' in 'FLUTTER' context to handle the native app.`);
  }
};

export const getContexts = async function (this: FlutterDriverHost): Promise<string[]> {
  const nativeContext = await this._proxydriver?.getContexts();
  if (nativeContext) {
    return [...(nativeContext as string[]), FLUTTER_CONTEXT_NAME];
  } else {
    return [FLUTTER_CONTEXT_NAME];
  }
};

export const driverShouldDoProxyCmd = function (this: FlutterDriverHost, command: string): boolean {
  if (!this._proxydriver) {
    return false;
  }

  if (this._currentContext === FLUTTER_CONTEXT_NAME) {
    return false;
  }

  if ([`getCurrentContext`, `setContext`, `getContexts`].includes(command)) {
    return false;
  }

  return true;
};
