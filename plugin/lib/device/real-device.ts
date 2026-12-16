import type * as Remotexpc from 'appium-ios-remotexpc';

import type {DeviceBridge} from './bridge.js';

/** What the device reports about its processes and apps. */
export interface DeviceProcesses {
  /** The running processes: `bundleIdentifier` only for those the device sees as apps, `path` is the executable's. */
  processes: Array<{pid: number; bundleIdentifier?: string; path?: string}>;
  /** The installed apps, with the folder of the bundle. */
  apps: Array<{bundleId: string; path: string}>;
}

/** What the bridge needs from `appium-ios-remotexpc`; tests replace it. */
export interface RealDeviceTools {
  /**
   * Opens a local port that reaches a port of the device over usbmux.
   * @returns The forward, to be stopped when the session ends.
   */
  forwardPort(udid: string, localPort: number, devicePort: number): Promise<{stop(): Promise<void>}>;
  /** Whether the device has a RemoteXPC tunnel, which the process lookup needs. */
  hasTunnel(udid: string): Promise<boolean>;
  /** The running processes and the installed apps of the device, from one look. */
  listProcesses(udid: string): Promise<DeviceProcesses>;
  /** Ends what the tools keep open between calls. */
  close(): Promise<void>;
}

/** What a {@link RealDeviceBridge} needs. */
interface RealDeviceBridgeOptions {
  /** UDID of the device. */
  udid: string;
  /** A free local port. */
  allocatePort: () => Promise<number>;
  /** The device operations; `appium-ios-remotexpc` by default, loaded when first needed. */
  tools?: RealDeviceTools;
}

/** Real iOS device access through `appium-ios-remotexpc`: the port goes over usbmux, the process lookup through the tunnel. */
export class RealDeviceBridge implements DeviceBridge {
  /** The local port and its forward, per device port. */
  private readonly forwards = new Map<number, {localPort: number; forward: {stop(): Promise<void>}}>();
  private tools?: RealDeviceTools;
  private released = false;
  /** Set once the device turned out to have no tunnel: the lookup is not tried again in this session. */
  private noTunnel = false;
  /** Ends when the forward in progress is done: forwards run one at a time. */
  private tail: Promise<void> = Promise.resolve();

  /** @param options The device and, for tests, its operations. */
  constructor(private readonly options: RealDeviceBridgeOptions) {}

  /** Without a tunnel the app's process cannot be listed. */
  readonly processCheckHint = 'start a RemoteXPC tunnel with `sudo appium driver run xcuitest tunnel-creation`';

  /** Forwards a local port to the device port; the same device port keeps its forward, which serves every connection. */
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

  /**
   * The ids of the processes of the app, from the device's process list.
   * @returns `undefined` when the device has no tunnel, so the processes cannot be listed.
   */
  async appPids(appId: string): Promise<number[] | undefined> {
    if (this.noTunnel) {
      return undefined;
    }
    const tools = await this.getTools();
    if (!(await tools.hasTunnel(this.options.udid))) {
      this.noTunnel = true;
      return undefined;
    }
    const {processes, apps} = await tools.listProcesses(this.options.udid);
    // An app that was not started as one (for example by a debugger) has no bundle id in the list: use its folder
    const bundle = apps.find((a) => a.bundleId === appId)?.path;
    const inBundle = (path?: string) =>
      bundle !== undefined && path !== undefined && stripPrivate(path).startsWith(`${stripPrivate(bundle)}/`);
    return processes.filter((p) => p.bundleIdentifier === appId || inBundle(p.path)).map((p) => p.pid);
  }

  /** Stops the forwards and refuses further ones. */
  async release(): Promise<void> {
    this.released = true;
    const forwards = [...this.forwards.values()];
    this.forwards.clear();
    const tools = this.tools;
    this.tools = undefined;
    await Promise.allSettled([...forwards.map(({forward}) => forward.stop()), tools?.close()]);
  }

  private async forwardNow(devicePort: number): Promise<number> {
    this.assertNotReleased();
    const existing = this.forwards.get(devicePort);
    if (existing) {
      return existing.localPort;
    }
    const tools = await this.getTools();
    const localPort = await this.options.allocatePort();
    this.assertNotReleased();
    const forward = await tools.forwardPort(this.options.udid, localPort, devicePort);
    if (this.released) {
      // The session ended while the forward was starting: nobody else will stop it
      await forward.stop().catch(() => {});
      this.assertNotReleased();
    }
    this.forwards.set(devicePort, {localPort, forward});
    return localPort;
  }

  private assertNotReleased(): void {
    if (this.released) {
      throw new Error('The real device bridge is released');
    }
  }

  private async getTools(): Promise<RealDeviceTools> {
    this.tools ??= this.options.tools ?? (await loadRealDeviceTools());
    return this.tools;
  }
}

/** Paths of one place come with and without `/private`. */
function stripPrivate(path: string): string {
  return path.replace(/^\/private(?=\/)/, '');
}

/** Loads `appium-ios-remotexpc`, which is an optional dependency: it is needed for real iOS devices only. */
async function loadRealDeviceTools(): Promise<RealDeviceTools> {
  let remotexpc: typeof Remotexpc;
  try {
    remotexpc = await import('appium-ios-remotexpc');
  } catch (err) {
    throw new Error(`Real iOS devices need the optional dependency 'appium-ios-remotexpc': ${(err as Error).message}`, {
      cause: err,
    });
  }
  const {DevicePortForwarder, Services, connectViaUsbmux} = remotexpc;
  // The DVT connection takes from 1 to 40 s to open: it is opened once, and the attempts that give up before it is
  // ready wait for the same one
  let dvt: ReturnType<typeof Services.startDVTService> | undefined;
  const dispose = async (): Promise<void> => {
    const current = dvt;
    dvt = undefined;
    await (await current?.catch(() => undefined))?.dvtService.close().catch(() => {});
  };
  return {
    async forwardPort(udid, localPort, devicePort) {
      const forwarder = new DevicePortForwarder(localPort, devicePort, {
        primaryConnector: () => connectViaUsbmux(udid, devicePort),
      });
      await forwarder.start();
      return {stop: () => forwarder.stop()};
    },
    async hasTunnel(udid) {
      return (await Services.getAvailableTransports(udid)).tunnel;
    },
    async listProcesses(udid) {
      const opening = (dvt ??= Services.startDVTService(udid));
      try {
        const service = await opening;
        const [processes, apps] = await Promise.all([service.deviceInfo.proclist(), service.appListing.list()]);
        return {
          processes: processes.map((p) => ({pid: p.pid, bundleIdentifier: p.bundleIdentifier, path: p.realAppName})),
          apps: apps.map((a) => ({bundleId: a.CFBundleIdentifier, path: a.BundlePath})),
        };
      } catch (err) {
        // A dead connection must not be reused
        if (dvt === opening) {
          await dispose();
        }
        throw err;
      }
    },
    close: dispose,
  };
}
