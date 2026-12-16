import {normalizePlatformName} from '../platform.js';
import {AndroidPlatform} from './android.js';
import {IosPlatform} from './ios.js';
import type {Platform} from './platform.js';

/** The platforms with a native driver behind them; add a platform here. */
const platforms: readonly Platform[] = [new AndroidPlatform(), new IosPlatform()];

/** The platform that serves the `platformName` (any case), if there is one. */
export function findPlatform(platformName: unknown): Platform | undefined {
  const name = normalizePlatformName(platformName);
  return platforms.find((platform) => platform.matches(name));
}
