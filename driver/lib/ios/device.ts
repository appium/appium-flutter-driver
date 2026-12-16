import type {Socket} from 'node:net';

import {connectViaUsbmux, Services} from 'appium-ios-remotexpc';

type StartDvt = (udid: string) => ReturnType<typeof Services.startDVTService>;

/** Real iOS device operations, behind an object so tests can replace them. */
export const deviceTools = {
  /** Opens a connection to a port of the device over usbmux; the caller closes it. */
  async connectPort(udid: string, port: number): Promise<Socket> {
    return await connectViaUsbmux(udid, port);
  },

  /** Starts the app, killing a running instance. Needs the RemoteXPC tunnel of the device. */
  async launchApp(
    udid: string,
    bundleId: string,
    args: string[] = [],
    env: Record<string, string> = {},
    startDvt: StartDvt = (id) => Services.startDVTService(id),
  ): Promise<void> {
    const {dvtService, processControl} = await startDvt(udid);
    try {
      await processControl.launch({
        bundleId,
        arguments: args,
        environment: env,
        killExisting: true,
        startSuspended: false,
      });
    } finally {
      await dvtService.close().catch(() => {});
    }
  },
};
