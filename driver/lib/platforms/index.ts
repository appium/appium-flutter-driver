import {AndroidPlatform} from './android.js';
import {DesktopChromiumPlatform} from './desktop-chromium.js';
import {IosPlatform} from './ios.js';
import {NativeDesktopPlatform} from './native-desktop.js';
import type {Platform, PlatformCaps} from './platform.js';

/** The platforms of the driver, in the order they claim a session; add a platform here. */
const platforms: readonly Platform[] = [
  new AndroidPlatform(),
  new IosPlatform(),
  new NativeDesktopPlatform(),
  new DesktopChromiumPlatform(),
];

/** The platform that serves the session that the capabilities request, if there is one. */
export function findPlatform(caps: PlatformCaps): Platform | undefined {
  return platforms.find((platform) => platform.matches(caps));
}

/** The `platformName` values (lower case) that some platform serves. */
export function listPlatformNames(): string[] {
  return [...new Set(platforms.flatMap((platform) => platform.platformNames))];
}
