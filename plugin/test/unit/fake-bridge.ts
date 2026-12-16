import type {DeviceBridge} from '../../lib/device/bridge.js';
import type {FakeVm} from './fake-vm.js';

/** A device bridge whose "forward" is the fake VM's own port; records what the session asks for. */
export class FakeBridge implements DeviceBridge {
  readonly forwards: number[] = [];
  releases = 0;
  /** Process ids of the app; `undefined` follows the fake VM's pid. */
  pids?: number[];
  readonly pidQueries: string[] = [];

  constructor(private readonly vm: FakeVm) {}

  async forward(devicePort: number): Promise<number> {
    this.forwards.push(devicePort);
    return this.vm.listeningPort;
  }

  async appPids(appId: string): Promise<number[]> {
    this.pidQueries.push(appId);
    return this.pids ?? [this.vm.pid];
  }

  async release(): Promise<void> {
    this.releases++;
  }
}
