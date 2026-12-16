import type {LaunchableBridge} from '../../lib/device/bridge.js';
import {AndroidPlatform} from '../../lib/platforms/android.js';
import {IosPlatform} from '../../lib/platforms/ios.js';
import type {Platform} from '../../lib/platforms/platform.js';
import {FlutterPlugin} from '../../lib/plugin.js';

/** What a platform asked its device bridge to be made for. */
type BridgeSpec = {
  platform: 'android' | 'ios';
  udid?: string;
  simulator?: boolean;
  deviceSetPath?: string;
  adbPort?: number;
  remoteAdbHost?: string;
};

/** The plugin with the device-dependent hooks stubbed out. */
export class TestPlugin extends FlutterPlugin {
  /** Ports handed out by `allocatePort`, in order. */
  ports = [48000, 48001];
  readonly bridgeSpecs: BridgeSpec[] = [];
  /** Whether iOS devices count as simulators (otherwise they are real devices). */
  simulator = true;

  constructor(
    name: string,
    private readonly bridge: LaunchableBridge,
  ) {
    super(name);
  }

  protected override async allocatePort(): Promise<number> {
    return this.ports.shift() ?? 49000;
  }

  protected override platforms(): Platform[] {
    return [
      new AndroidPlatform({
        allocatePort: () => this.allocatePort(),
        createBridge: (spec) => (this.bridgeSpecs.push({platform: 'android', ...spec}), this.bridge),
      }),
      new IosPlatform({
        allocatePort: () => this.allocatePort(),
        isSimulatorUdid: () => this.simulator,
        createBridge: (spec) => (this.bridgeSpecs.push({platform: 'ios', ...spec}), this.bridge),
      }),
    ];
  }
}
