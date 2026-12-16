import {AndroidPlatform} from './android.js';
import {IosPlatform} from './ios.js';
import type {Platform} from './platform.js';

/**
 * The platforms the plugin works on. To add one: implement {@link Platform} in this folder and list it here.
 * @param env What the platforms need from the plugin.
 * @param env.allocatePort A free port on this host.
 */
export function builtInPlatforms(env: {allocatePort: () => Promise<number>}): Platform[] {
  return [new AndroidPlatform(env), new IosPlatform(env)];
}
