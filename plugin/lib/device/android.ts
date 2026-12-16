import {ADB} from 'appium-adb';

import type {DeviceBridge} from './bridge.js';
import {findFreePort} from './ports.js';

const ADB_EXEC_TIMEOUT_MS = 20_000;

export interface AndroidBridgeOptions {
  udid?: string;
  adbPort?: number;
  remoteAdbHost?: string;
}

/** Android device access through its own `appium-adb` instance, independent of the host driver's. */
export class AndroidBridge implements DeviceBridge {
  private adb?: ADB;
  private readonly forwards = new Set<number>();

  constructor(private readonly options: AndroidBridgeOptions) {}

  async forward(devicePort: number): Promise<number> {
    const adb = await this.getAdb();
    const localPort = await findFreePort();
    await adb.forwardPort(localPort, devicePort);
    this.forwards.add(localPort);
    return localPort;
  }

  async appPids(appId: string): Promise<number[]> {
    return await (await this.getAdb()).listAppProcessIds(appId);
  }

  async release(): Promise<void> {
    const adb = this.adb;
    const ports = [...this.forwards];
    this.forwards.clear();
    if (!adb) {
      return;
    }
    // The device may be gone already; one failed removal must not keep the others
    await Promise.allSettled(ports.map((port) => adb.removePortForward(port)));
  }

  private async getAdb(): Promise<ADB> {
    this.adb ??= await ADB.createADB({...this.options, adbExecTimeout: ADB_EXEC_TIMEOUT_MS});
    return this.adb;
  }
}
