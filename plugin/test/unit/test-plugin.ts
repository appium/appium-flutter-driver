import type {DeviceBridge} from '../../lib/device/bridge.js';
import {type BridgeSpec, FlutterPlugin} from '../../lib/plugin.js';

/** The plugin with the device-dependent hooks stubbed out. */
export class TestPlugin extends FlutterPlugin {
  /** Ports handed out by `allocatePort`, in order. */
  ports = [48000, 48001];
  readonly bridgeSpecs: BridgeSpec[] = [];
  /** Why the iOS device cannot be used, when it should not be. */
  iosError?: string;

  constructor(
    name: string,
    private readonly bridge: DeviceBridge,
  ) {
    super(name);
  }

  protected override async allocatePort(): Promise<number> {
    return this.ports.shift() ?? 49000;
  }

  protected override async iosProblem(): Promise<string | undefined> {
    return this.iosError;
  }

  protected override createBridge(spec: BridgeSpec): DeviceBridge {
    this.bridgeSpecs.push(spec);
    return this.bridge;
  }
}
