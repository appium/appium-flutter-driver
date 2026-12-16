import type {ExternalDriver} from '@appium/types';

import {withVmServiceExtras} from '../capabilities.js';
import {toW3cError} from '../error-mapping.js';
import type {Next} from '../types.js';
import type {CommandHost} from './host.js';

/**
 * `mobile: activateApp` for the app under test: the app is started with the pinned VM service port again,
 * which the host driver's own launch leaves out. Other apps, and sessions without a pinned port, go to the host.
 * @param host The plugin the command belongs to.
 * @param next Continues with the host driver.
 * @param driver The host driver.
 * @param args The arguments of the script: an object with the `appId`.
 */
export async function activateApp(
  host: CommandHost,
  next: Next,
  driver: ExternalDriver,
  args: unknown[],
): Promise<unknown> {
  const session = host._session;
  const requested = (args[0] as {appId?: unknown} | undefined)?.appId;
  const ours = host._appId(driver);
  if (!session || session.devicePort === undefined || typeof requested !== 'string' || requested !== ours) {
    return await next();
  }
  try {
    await session.launch(requested, withVmServiceExtras(host._intentArguments ?? '', session.devicePort));
  } catch (err) {
    throw toW3cError(err);
  }
  return null;
}
