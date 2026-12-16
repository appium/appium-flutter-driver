import type {AppiumLogger} from '@appium/types';

import {deviceTools} from './device.js';

/**
 * Launch the given bundle id on a real device, with the arguments and the environment.
 * @throws If the launch fails, for example because the device has no RemoteXPC tunnel.
 */
export const launchApp = async (
  log: AppiumLogger,
  udid: string,
  bundleId: string,
  args = [],
  env = {},
): Promise<void> => {
  log.info(
    `Launching app ${bundleId} with arguments ${JSON.stringify(args)} and env ${JSON.stringify(env)} on device ${udid}`,
  );
  try {
    await deviceTools.launchApp(udid, bundleId, args, env);
  } catch (err) {
    throw new Error(
      `Failed to launch '${bundleId}'. Launching needs a RemoteXPC tunnel for the device: ` +
        `start it with 'sudo appium driver run xcuitest tunnel-creation'. Original error: ${err.message}`,
      {cause: err},
    );
  }
};
