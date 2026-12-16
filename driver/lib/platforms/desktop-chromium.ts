import {errors} from 'appium/driver.js';

import {normalizePlatformName} from '../platform.js';
import {DesktopChromium} from './chromium-browser.js';
import {
  COMMANDS_WITHOUT_NATIVE_DRIVER,
  type Platform,
  type PlatformCaps,
  type PlatformHost,
  type PlatformSession,
  type StartedPlatform,
} from './platform.js';

/** A session that drives the Flutter web app of a desktop browser; it has no native driver and no Dart VM Service. */
export class DesktopChromiumSession implements PlatformSession {
  public readonly label = 'desktop Chromium';
  public readonly native = null;
  public readonly vmOnly = false;
  public readonly servesWebViewItself = false;
  public readonly vmServiceUrl = null;
  public readonly unsupportedCommands: ReadonlySet<string> = new Set(COMMANDS_WITHOUT_NATIVE_DRIVER);
  public logMonitor = null;

  constructor(public readonly browser: DesktopChromium) {}

  /** Not supported: the browser has no Dart VM Service to connect to. */
  public async connect(): Promise<never> {
    throw new errors.UnsupportedOperationError('A desktop Chromium session has no Dart VM Service connection');
  }

  /** Stops the browser driver. */
  public async stop(): Promise<void> {
    await this.browser.stop();
  }
}

/** Desktop Chromium: Chrome, or Edge on Windows, driven through ChromeDriver. */
export class DesktopChromiumPlatform implements Platform {
  public readonly platformNames = ['mac', 'linux', 'windows'];

  public matches(caps: PlatformCaps): boolean {
    return this.platformNames.includes(normalizePlatformName(caps.platformName));
  }

  /** Starts the browser. */
  public async start(host: PlatformHost, caps: Record<string, any>): Promise<StartedPlatform> {
    const isEdge = caps.platformName.toLowerCase() === 'windows' && caps.browserName?.toLowerCase() === 'microsoftedge';
    if (!isEdge && caps.browserName?.toLowerCase() !== 'chrome') {
      throw new errors.SessionNotCreatedError(
        'Desktop Flutter sessions require browserName "chrome" or, on Windows, "MicrosoftEdge"',
      );
    }
    const browser = new DesktopChromium(
      caps.chromedriverPort,
      isEdge ? 'MicrosoftEdge' : 'chrome',
      host.isFeatureEnabled('chromedriver_allow_any_executable'),
    );
    const session = new DesktopChromiumSession(browser);
    try {
      const browserCaps = await browser.start(caps.headless, caps.clipboardOrigin);
      return {session, socket: null, resultCaps: {browserVersion: browserCaps.browserVersion}};
    } catch (e) {
      await session.stop().catch((stopError) => host.log.warn(`Could not stop the browser: ${stopError.message}`));
      throw e;
    }
  }
}
