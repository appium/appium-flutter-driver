import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../driver.js';

/** Relaunch an app with fresh arguments and environment on a physical iOS device. */
export async function launchApp(
  driver: FlutterDriver['proxydriver'],
  bundleId: string,
  args: string[] = [],
  environment: Record<string, string> = {},
): Promise<void> {
  if (!driver || !('remoteXPCFacade' in driver) || !driver.isRealDevice()) {
    throw new errors.UnsupportedOperationError('flutter:launchApp requires a physical iOS device session');
  }

  const {remoteXPCFacade} = driver;
  if (!(await remoteXPCFacade.isTunnelTier())) {
    // XCTest ignores launch options when the app is already running.
    await driver.mobileTerminateApp(bundleId);
    await driver.mobileLaunchApp(bundleId, args, environment);
    return;
  }

  const dvt = await remoteXPCFacade.requireTunnelService('flutter:launchApp', (services) =>
    services.startDVTService(remoteXPCFacade.udid),
  );
  try {
    await dvt.processControl.launch({bundleId, arguments: args, environment, killExisting: true});
  } finally {
    await dvt.dvtService.close();
  }
}
