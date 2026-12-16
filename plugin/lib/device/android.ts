import type {ADB as AdbClass} from 'appium-adb';

import type {LaunchableBridge} from './bridge.js';

const ADB_EXEC_TIMEOUT_MS = 20_000;

/** The adb operations the bridge uses. */
export interface AdbTools {
  forwardPort(systemPort: string | number, devicePort: string | number): Promise<void>;
  removePortForward(systemPort: string | number): Promise<void>;
  listAppProcessIds(pkg: string): Promise<number[]>;
  resolveLaunchableActivity(pkg: string): Promise<string>;
  startApp(options: {
    pkg: string;
    activity: string;
    waitActivity: string;
    stopApp: boolean;
    optionalIntentArguments: string;
  }): Promise<string>;
}

/** What an {@link AndroidBridge} needs to reach the device. */
interface AndroidBridgeOptions {
  /** A free local port for a port forward. */
  allocatePort: () => Promise<number>;
  /** Serial of the device; the only or first device when absent. */
  udid?: string;
  /** Port of the adb server. */
  adbPort?: number;
  /** Host of the adb server. */
  remoteAdbHost?: string;
  /** Creates the adb instance; `appium-adb` by default. */
  createAdb?: () => Promise<AdbTools>;
}

/** Android device access through its own `appium-adb` instance, independent of the host driver's. */
export class AndroidBridge implements LaunchableBridge {
  private adb?: AdbTools;
  /** Local port per device port. */
  private readonly forwards = new Map<number, number>();
  private released = false;
  /** Ends when the forward in progress is done: forwards run one at a time. */
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly options: AndroidBridgeOptions) {}

  /** Forwards a local port to the device port, one forward at a time; the same device port keeps its local port. */
  async forward(devicePort: number): Promise<number> {
    const previous = this.tail;
    let done!: () => void;
    this.tail = new Promise<void>((resolve) => (done = resolve));
    await previous;
    try {
      return await this.forwardNow(devicePort);
    } finally {
      done();
    }
  }

  /** The ids of the processes of the app. */
  async appPids(appId: string): Promise<number[]> {
    return await (await this.getAdb()).listAppProcessIds(appId);
  }

  /** Starts the app's launcher activity with the arguments; a running app is only brought forward. */
  async launch(appId: string, intentArguments: string): Promise<void> {
    const adb = await this.getAdb();
    const activity = await adb.resolveLaunchableActivity(appId);
    await adb.startApp({
      pkg: appId,
      activity,
      waitActivity: '*',
      stopApp: false,
      optionalIntentArguments: intentArguments,
    });
  }

  /** Removes the forwards made and refuses further ones; a forward still running removes itself. */
  async release(): Promise<void> {
    this.released = true;
    const adb = this.adb;
    const ports = [...this.forwards.values()];
    this.forwards.clear();
    if (!adb) {
      return;
    }
    // The device may be gone already; one failed removal must not keep the others
    await Promise.allSettled(ports.map((port) => adb.removePortForward(port)));
  }

  private async forwardNow(devicePort: number): Promise<number> {
    this.assertNotReleased();
    const adb = await this.getAdb();
    // The same pair again is harmless, and restores a forward that adb lost
    const localPort = this.forwards.get(devicePort) ?? (await this.options.allocatePort());
    this.assertNotReleased();
    await adb.forwardPort(localPort, devicePort);
    if (this.released) {
      // The session ended while adb was working: nobody else will remove this one
      await adb.removePortForward(localPort).catch(() => {});
      this.assertNotReleased();
    }
    this.forwards.set(devicePort, localPort);
    return localPort;
  }

  /** Loads `appium-adb`, which is an optional dependency: it is needed for Android only. */
  private async createAdb(): Promise<AdbTools> {
    let ADB: typeof AdbClass;
    try {
      ({ADB} = await import('appium-adb'));
    } catch (err) {
      throw new Error(`Android needs the optional dependency 'appium-adb': ${(err as Error).message}`, {cause: err});
    }
    return await ADB.createADB({
      udid: this.options.udid,
      adbPort: this.options.adbPort,
      remoteAdbHost: this.options.remoteAdbHost,
      adbExecTimeout: ADB_EXEC_TIMEOUT_MS,
    });
  }

  private assertNotReleased(): void {
    if (this.released) {
      throw new Error('The Android bridge is released');
    }
  }

  private async getAdb(): Promise<AdbTools> {
    this.adb ??= await (this.options.createAdb?.() ?? this.createAdb());
    return this.adb;
  }
}
