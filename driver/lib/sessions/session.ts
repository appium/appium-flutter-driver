import type {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';
import type {XCUITestDriver} from 'appium-xcuitest-driver';
import {errors} from 'appium/driver.js';
import _ from 'lodash';

import type {FlutterDriver} from '../driver.js';
import {PLATFORM} from '../platform.js';
import {startAndroidSession, connectAndroidSession} from './android.js';
import {DesktopChromium} from './desktop-chromium.js';
import {startIOSSession, connectIOSSession} from './ios.js';
import {connectSocket} from './observatory.js';

export const reConnectFlutterDriver = async function (
  this: FlutterDriver,
  caps: Record<string, any>,
  clearLog: boolean = true,
) {
  // setup proxies - if platformName is not empty, make it less case sensitive
  if (!caps.platformName) {
    this.log.errorWithException(new Error(`No platformName was given`));
  }

  if (this.nativeDesktop) {
    const nextSocket = await connectSocket.call(this, caps.observatoryWsUri, caps);
    this.socket?.dispose();
    this.socket = nextSocket;
    return;
  }

  if (this.socket) {
    try {
      this.socket.close();
    } catch {}
    this.socket = null;
  }

  switch (_.toLower(caps.platformName)) {
    case PLATFORM.IOS:
      this.socket = await connectIOSSession.bind(this)(this.proxydriver, caps, clearLog);
      break;
    case PLATFORM.ANDROID:
      this.socket = await connectAndroidSession.bind(this)(this.proxydriver, caps, clearLog);
      break;
    default:
      this.log.errorWithException(
        new Error(
          `Unsupported platformName: ${caps.platformName}. ` +
            `Only the following platforms are supported: ${_.keys(PLATFORM)}`,
        ),
      );
  }
};

export const createSession: any = async function (this: FlutterDriver, sessionId: string, caps, ...args) {
  try {
    if (['mac', 'windows'].includes(_.toLower(caps.platformName)) && !caps.browserName) {
      if (!URL.canParse(caps.observatoryWsUri) || !['ws:', 'wss:'].includes(new URL(caps.observatoryWsUri).protocol)) {
        throw new errors.SessionNotCreatedError(
          'Native desktop sessions require appium:observatoryWsUri with a ws:// or wss:// Dart VM Service URL',
        );
      }
      this.nativeDesktop = true;
      this.socket = await connectSocket.call(this, caps.observatoryWsUri, caps);
      this.connectedVmServiceUrl = caps.observatoryWsUri;
      return [sessionId, this.opts];
    }
    // setup proxies - if platformName is not empty, make it less case sensitive
    switch (_.toLower(caps.platformName)) {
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
        this.desktopChromium = new DesktopChromium(caps.chromedriverPort, isEdge ? 'MicrosoftEdge' : 'chrome');
        const browserCaps = await this.desktopChromium.start(caps.headless, caps.clipboardOrigin);
        return [sessionId, {...this.opts, browserVersion: browserCaps.browserVersion}];
      }
      case PLATFORM.IOS:
        [this.proxydriver, this.socket] = await startIOSSession.bind(this)(caps, ...args);
        (this.proxydriver as XCUITestDriver).relaxedSecurityEnabled = this.relaxedSecurityEnabled;
        (this.proxydriver as XCUITestDriver).denyInsecure = this.denyInsecure;
        (this.proxydriver as XCUITestDriver).allowInsecure = this.allowInsecure;

        break;
      case PLATFORM.ANDROID:
        [this.proxydriver, this.socket] = await startAndroidSession.bind(this)(caps, ...args);
        (this.proxydriver as AndroidUiautomator2Driver).relaxedSecurityEnabled = this.relaxedSecurityEnabled;
        (this.proxydriver as AndroidUiautomator2Driver).denyInsecure = this.denyInsecure;
        (this.proxydriver as AndroidUiautomator2Driver).allowInsecure = this.allowInsecure;
        break;
      default:
        this.log.errorWithException(
          new Error(
            `Unsupported platformName: ${caps.platformName}. ` +
              `Only the following platforms are supported: ${_.keys(PLATFORM)}`,
          ),
        );
    }

    return [sessionId, this.opts];
  } catch (e) {
    await this.deleteSession();
    throw e;
  }
};
