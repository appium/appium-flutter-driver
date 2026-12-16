import type {LaunchableBridge} from '../../lib/device/bridge.js';
import {AndroidPlatform} from '../../lib/platforms/android.js';
import type {Platform} from '../../lib/platforms/platform.js';
import {FlutterPlugin} from '../../lib/plugin.js';
import {FakeVm} from '../unit/fake-vm.js';

const VM_PID = 1234;
let vm: Promise<FakeVm> | undefined;

/** "Forwarding" is the identity: the fake VM listens on the host already. */
class LoopbackBridge implements LaunchableBridge {
  async forward(devicePort: number): Promise<number> {
    return devicePort;
  }
  async appPids(): Promise<number[]> {
    return [VM_PID];
  }
  async launch(): Promise<void> {}
  async release(): Promise<void> {}
}

function startVm(): Promise<FakeVm> {
  const reply = (response: unknown) => ({isError: false, response});
  return new FakeVm({pid: VM_PID})
    .onDriver('get_health', () => reply({status: 'ok'}))
    .onDriver('waitFor', () => reply({}))
    .onDriver('tap', () => reply({}))
    .onDriver('get_text', () => reply({text: 'fake text'}))
    .onDriver('screenshot', () => reply({data: 'ZmFrZSBQTkc='}))
    .start();
}

/** Android with a fake device; `platformName: Fake` selects it. */
class FakeAndroidPlatform extends AndroidPlatform {
  override matches(platformName: string): boolean {
    return platformName === 'fake' || super.matches(platformName);
  }
}

/** The plugin in a real Appium server with a fake Dart VM service instead of a device. */
export class FixturePlugin extends FlutterPlugin {
  protected override async allocatePort(): Promise<number> {
    vm ??= startVm();
    return (await vm).listeningPort;
  }

  protected override platforms(): Platform[] {
    return [
      new FakeAndroidPlatform({allocatePort: () => this.allocatePort(), createBridge: () => new LoopbackBridge()}),
    ];
  }
}
