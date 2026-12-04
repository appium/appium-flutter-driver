import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../driver.js';
import {log} from '../logger.js';

export const FLUTTER_CONTEXT_NAME = `FLUTTER`;
export const NATIVE_CONTEXT_NAME = `NATIVE_APP`;

export const getCurrentContext = async function (this: FlutterDriver): Promise<string> {
  return this.currentContext;
};

export const setContext = async function (this: FlutterDriver, context: string) {
  if (this.nativeDesktop && context !== FLUTTER_CONTEXT_NAME) {
    throw new errors.UnsupportedOperationError('Native desktop sessions only support the FLUTTER context');
  }
  if (this.desktopChrome && context !== FLUTTER_CONTEXT_NAME) {
    throw new errors.UnsupportedOperationError('Desktop Chrome sessions only support the FLUTTER context');
  }
  if ([FLUTTER_CONTEXT_NAME, NATIVE_CONTEXT_NAME].includes(context)) {
    this.proxyWebViewActive = false;
    // Set 'native context' when flutter driver sets the context to FLUTTER_CONTEXT_NAME
    if (this.proxydriver) {
      log.debug(`Setting downstream drier context to '${NATIVE_CONTEXT_NAME}' in context '${context}'.`);
      // @ts-expect-error this exist in xcuitestdriver or uia2 driver
      await this.proxydriver.setContext(NATIVE_CONTEXT_NAME);
    }
  } else {
    // this case may be 'webview'
    if (this.proxydriver) {
      log.debug(`Setting downstream drier context to '${context}'.`);
      // @ts-expect-error this exist in xcuitestdriver or uia2 driver
      await this.proxydriver.setContext(context);
      this.proxyWebViewActive = true;
    }
  }
  this.currentContext = context;
  if (context === FLUTTER_CONTEXT_NAME) {
    log.debug(`Downstream driver context is set as 'NATIVE_APP' in 'FLUTTER' context to handle the native app.`);
  }
};

export const getContexts = async function (this: FlutterDriver): Promise<string[]> {
  // @ts-expect-error this exist in xcuitestdriver or uia2 driver
  const nativeContext = await this.proxydriver?.getContexts();
  if (nativeContext) {
    return [...(nativeContext as string[]), FLUTTER_CONTEXT_NAME];
  } else {
    return [FLUTTER_CONTEXT_NAME];
  }
};

export const driverShouldDoProxyCmd = function (this: FlutterDriver, command: string): boolean {
  if (!this.proxydriver) {
    return false;
  }

  if (this.currentContext === FLUTTER_CONTEXT_NAME) {
    return false;
  }

  if ([`getCurrentContext`, `setContext`, `getContexts`].includes(command)) {
    return false;
  }

  return true;
};
