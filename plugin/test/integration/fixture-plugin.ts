import type {W3CCaps} from '../../lib/capabilities.js';
import type {DeviceBridge} from '../../lib/device/bridge.js';
import {type BridgeSpec, FlutterPlugin} from '../../lib/plugin.js';
import {FakeVm} from '../unit/fake-vm.js';

const VM_PID = 1234;
let vm: Promise<FakeVm> | undefined;

/** "Forwarding" is the identity: the fake VM listens on the host already. */
class LoopbackBridge implements DeviceBridge {
  async forward(devicePort: number): Promise<number> {
    return devicePort;
  }
  async appPids(): Promise<number[]> {
    return [VM_PID];
  }
  async release(): Promise<void> {}
}

/** The plugin in a real Appium server with a fake Dart VM service instead of a device; "Fake" counts as Android. */
export class FixturePlugin extends FlutterPlugin {
  protected override targetPlatform(caps: W3CCaps): BridgeSpec['platform'] | undefined {
    return JSON.stringify(caps).includes('"Fake"') ? 'android' : super.targetPlatform(caps);
  }

  protected override async allocatePort(): Promise<number> {
    vm ??= new FakeVm({pid: VM_PID}).start();
    return (await vm).listeningPort;
  }

  protected override createBridge(): DeviceBridge {
    return new LoopbackBridge();
  }
}
