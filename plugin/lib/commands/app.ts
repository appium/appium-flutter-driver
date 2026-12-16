import type {ExternalDriver} from '@appium/types';
import {util} from 'appium/support.js';

import {withVmServiceExtras, withVmServiceFlags} from '../capabilities.js';
import {toW3cError} from '../error-mapping.js';
import type {Next} from '../types.js';
import type {CommandHost} from './host.js';

/**
 * `mobile: activateApp` for the app under test (where the host's own launch loses the pinned VM service port, which
 * is Android): the app is started with the port again. Other apps, and sessions without a pinned port, go to the host.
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
  if (!session?.canLaunch || session.devicePort === undefined || typeof requested !== 'string' || requested !== ours) {
    return await next();
  }
  try {
    await session.launch(requested, withVmServiceExtras(host._intentArguments ?? '', session.devicePort));
  } catch (err) {
    throw toW3cError(err);
  }
  return null;
}

/**
 * `mobile: launchApp` for the app under test (iOS): the pinned VM service flags are added to its launch
 * `arguments`, which replace the ones the session started with. Goes on to the host in every case.
 * @param host The plugin the command belongs to.
 * @param next Continues with the host driver.
 * @param driver The host driver.
 * @param args The arguments of the script: an object with the `bundleId` and optionally `arguments`.
 */
export async function launchApp(
  host: CommandHost,
  next: Next,
  driver: ExternalDriver,
  args: unknown[],
): Promise<unknown> {
  const port = host._session?.devicePort;
  const options = args[0];
  const launchArgs = util.isPlainObject(options) ? options.arguments : undefined;
  if (
    port !== undefined &&
    host._platform === 'ios' &&
    util.isPlainObject(options) &&
    options.bundleId === host._appId(driver) &&
    (launchArgs === undefined || Array.isArray(launchArgs))
  ) {
    // The host receives these very objects
    options.arguments = withVmServiceFlags(launchArgs ?? [], port);
  }
  return await next();
}
