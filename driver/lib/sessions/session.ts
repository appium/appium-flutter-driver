import type {W3CDriverCaps} from '@appium/types';
import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {normalizePlatformName, PLATFORM} from '../platform.js';
import {startAndroidSession, connectAndroidSession} from './android.js';
import {DesktopChromium} from './desktop-chromium.js';
import {startIOSSession, connectIOSSession} from './ios.js';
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

  if (this.nativeDesktop) {
    await reconnectNativeDesktop.call(this, caps);
    return;
  }

  const previousIsolateId = this.socket?.isolateId;
  if (this.socket) {
    try {
      this.socket.close();
    } catch {}
    this.socket = null;
  }

  switch (normalizePlatformName(caps.platformName)) {
    case PLATFORM.IOS:
      this.socket = await connectIOSSession.bind(this)(this.proxydriver, caps, clearLog, previousIsolateId);
      break;
    case PLATFORM.ANDROID:
      this.socket = await connectAndroidSession.bind(this)(this.proxydriver, caps, clearLog);
      break;
    default:
      throw this.log.errorWithException(
        new Error(
          `Unsupported platformName: ${caps.platformName}. ` +
            `Only the following platforms are supported: ${Object.keys(PLATFORM)}`,
        ),
      );
  }
};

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
    let proxy: NonNullable<FlutterDriverHost['proxydriver']>;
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
        this.desktopChromium = new DesktopChromium(
          caps.chromedriverPort,
          isEdge ? 'MicrosoftEdge' : 'chrome',
          this.isFeatureEnabled('chromedriver_allow_any_executable'),
        );
        const browserCaps = await this.desktopChromium.start(caps.headless, caps.clipboardOrigin);
        return [sessionId, {...this.opts, browserVersion: browserCaps.browserVersion}];
      }
      case PLATFORM.IOS:
        [proxy, this.socket] = await startIOSSession.call(this, caps, w3cCaps);
        break;
      case PLATFORM.ANDROID:
        [proxy, this.socket] = await startAndroidSession.call(this, caps, w3cCaps);
        break;
      default:
        throw this.log.errorWithException(
          new Error(
            `Unsupported platformName: ${caps.platformName}. ` +
              `Only the following platforms are supported: ${Object.keys(PLATFORM)}`,
          ),
        );
    }

    this.proxydriver = proxy;
    proxy.relaxedSecurityEnabled = this.relaxedSecurityEnabled;
    proxy.denyInsecure = this.denyInsecure;
    proxy.allowInsecure = this.allowInsecure;
    return [sessionId, this.opts];
  } catch (e) {
    await this.deleteSession();
    throw e;
  }
};
