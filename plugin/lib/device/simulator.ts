import type {DeviceBridge} from './bridge.js';

/** The simulator operations the bridge uses; `@appium/coresim` provides them. */
export interface SimulatorTools {
  /** The running processes of a booted simulator, with the bundle id of an app as `name` and its `group`. */
  listProcesses(udid: string): Promise<Array<{pid: number; group: string | null; name: string}>>;
}

/** What a {@link SimulatorBridge} needs. */
interface SimulatorBridgeOptions {
  /** UDID of the simulator. */
  udid: string;
  /** The device set that holds the simulator (`appium:simulatorDevicesSetPath`); the default one when absent. */
  deviceSetPath?: string;
  /** The simulator operations; `@appium/coresim` by default, loaded when first needed. */
  tools?: SimulatorTools;
}

/** iOS simulator access: it shares the loopback interface with this host, so there is nothing to forward. */
export class SimulatorBridge implements DeviceBridge {
  /** @param options The simulator and, for tests, its operations. */
  constructor(private readonly options: SimulatorBridgeOptions) {}

  /** The VM service listens on this host's loopback already: the port is its own local port. */
  async forward(devicePort: number): Promise<number> {
    return devicePort;
  }

  /** The ids of the processes of the app, from the simulator's launch services. */
  async appPids(appId: string): Promise<number[]> {
    const tools = this.options.tools ?? (await loadSimulatorTools(this.options.deviceSetPath));
    const processes = await tools.listProcesses(this.options.udid);
    return processes.filter((p) => p.group === 'UIKitApplication' && p.name === appId).map((p) => p.pid);
  }

  /** Nothing was set up. */
  async release(): Promise<void> {}
}

/**
 * Whether the UDID is a simulator's: those are UUIDs, whichever device set they live in, while the UDID of a device is
 * not (`00008030-0000000000000000`, or 40 hex digits on older ones).
 * @param udid The device's UDID.
 */
export function isSimulatorUdid(udid: string): boolean {
  return /^[0-9A-F]{8}-(?:[0-9A-F]{4}-){3}[0-9A-F]{12}$/i.test(udid);
}

/** Loads `@appium/coresim`, which is an optional dependency: it is needed for iOS simulators only. */
async function loadSimulatorTools(deviceSetPath?: string): Promise<SimulatorTools> {
  try {
    const {NativeSimctl} = await import('@appium/coresim');
    return new NativeSimctl(deviceSetPath === undefined ? undefined : {deviceSetPath});
  } catch (err) {
    throw new Error(
      `iOS simulators need the optional dependency '@appium/coresim' (macOS only): ${(err as Error).message}`,
      {cause: err},
    );
  }
}
