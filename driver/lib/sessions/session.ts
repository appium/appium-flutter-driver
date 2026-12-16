import type {W3CDriverCaps} from '@appium/types';
import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {normalizePlatformName, PLATFORM} from '../platform.js';
import {findPlatform} from '../platforms/index.js';
import {DesktopChromium} from './desktop-chromium.js';
import {startNativeDesktopSession, reconnectNativeDesktop} from './native-desktop.js';

export const reConnectFlutterDriver = async function (
  this: FlutterDriverHost,
  caps: Record<string, any>,
  clearLog: boolean = true,
) {
  // setup proxies - if platformName is not empty, make it less case sensitive
  if (!caps.platformName) {
    throw this.log.errorWithException(new Error(`No platformName was given`));
  }

  if (this._nativeDesktop) {
    await reconnectNativeDesktop.call(this, caps);
    return;
  }

  const previousIsolateId = this._socket?.isolateId;
  if (this._socket) {
    try {
      this._socket.close();
    } catch {}
    this._socket = null;
  }

  if (!findPlatform(caps.platformName)) {
    throw this.log.errorWithException(new Error(unsupportedPlatformMessage(caps.platformName)));
  }
  if (!this._platformSession) {
    throw this.log.errorWithException(new Error(`The ${caps.platformName} session was not started`));
  }
  const session = this._platformSession;
  try {
    this._socket = await session.connect({clearLog, preferredIsolateId: previousIsolateId});
  } finally {
    this._connectedVmServiceUrl = session.vmServiceUrl;
  }
};

function unsupportedPlatformMessage(platformName: string): string {
  return (
    `Unsupported platformName: ${platformName}. ` +
    `Only the following platforms are supported: ${Object.keys(PLATFORM)}`
  );
}

export const createSession: any = async function (
  this: FlutterDriverHost,
  sessionId: string,
  caps,
  w3cCaps: W3CDriverCaps,
) {
  try {
    if (['mac', 'windows'].includes(normalizePlatformName(caps.platformName)) && !caps.browserName) {
      await startNativeDesktopSession.call(this, caps);
      return [sessionId, this.opts];
    }
    switch (normalizePlatformName(caps.platformName)) {
      case 'mac':
      case 'linux':
      case 'windows': {
        const isEdge =
          caps.platformName.toLowerCase() === 'windows' && caps.browserName?.toLowerCase() === 'microsoftedge';
        if (!isEdge && caps.browserName?.toLowerCase() !== 'chrome') {
          throw new errors.SessionNotCreatedError(
            'Desktop Flutter sessions require browserName "chrome" or, on Windows, "MicrosoftEdge"',
          );
        }
        this._desktopChromium = new DesktopChromium(
          caps.chromedriverPort,
          isEdge ? 'MicrosoftEdge' : 'chrome',
          this.isFeatureEnabled('chromedriver_allow_any_executable'),
        );
        const browserCaps = await this._desktopChromium.start(caps.headless, caps.clipboardOrigin);
        return [sessionId, {...this.opts, browserVersion: browserCaps.browserVersion}];
      }
    }
    const platform = findPlatform(caps.platformName);
    if (!platform) {
      throw this.log.errorWithException(new Error(unsupportedPlatformMessage(caps.platformName)));
    }
    const {session, socket} = await platform.start(this, caps, w3cCaps);
    this._platformSession = session;
    this._socket = socket;
    this._connectedVmServiceUrl = session.vmServiceUrl;
    const proxy = session.native;
    this._proxydriver = proxy;
    proxy.relaxedSecurityEnabled = this.relaxedSecurityEnabled;
    proxy.denyInsecure = this.denyInsecure;
    proxy.allowInsecure = this.allowInsecure;
    return [sessionId, this.opts];
  } catch (e) {
    await this.deleteSession();
    throw e;
  }
};
