import {log} from './../logger.js';
import {deviceTools} from './device.js';

/**
 * Launch the given bundle id on a real device, with the arguments and the environment.
 */
export const launchApp = async (udid: string, bundleId: string, args = [], env = {}): Promise<boolean> => {
  try {
    log.info(
      `Launching app ${bundleId} with arguments ${JSON.stringify(args)} and env ${JSON.stringify(env)} on device ${udid}`,
    );
    await deviceTools.launchApp(udid, bundleId, args, env);
    return true;
  } catch (err) {
    log.warn(`Failed to launch '${bundleId}'. Original error: ${err.stderr || err.message}`);
    return false;
  }
};
