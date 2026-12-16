import type {DeviceBridge} from '../../lib/device/bridge.js';
import type {FakeVm} from './fake-vm.js';

/** A device bridge whose "forward" is the fake VM's own port; records what the session asks for. */
export class FakeBridge implements DeviceBridge {
  readonly forwards: number[] = [];
  releases = 0;
  /** The launches asked for, as `[appId, intentArguments]`. */
  readonly launches: Array<[string, string]> = [];
  /** Process ids of the app; `undefined` follows the fake VM's pid. */
  pids?: number[];
  /** Whether the device can list processes; if not, `appPids` has no answer. */
  canListProcesses = true;
  /** What the warning says to do when `appPids` has no answer. */
  processCheckHint?: string;
  readonly pidQueries: string[] = [];
  /** Milliseconds `forward` takes (`Infinity` never answers). */
  forwardDelay = 0;

  constructor(private readonly vm: FakeVm) {}

  async forward(devicePort: number): Promise<number> {
    this.forwards.push(devicePort);
    if (this.forwardDelay > 0) {
      // unref: a forward that never answers must not keep the test process alive
      await new Promise((resolve) => setTimeout(resolve, Math.min(this.forwardDelay, 2 ** 31 - 1)).unref());
    }
    return this.vm.listeningPort;
  }

  async appPids(appId: string): Promise<number[] | undefined> {
    this.pidQueries.push(appId);
    return this.canListProcesses ? (this.pids ?? [this.vm.pid]) : undefined;
  }

  async launch(appId: string, intentArguments: string): Promise<void> {
    this.launches.push([appId, intentArguments]);
  }

  async release(): Promise<void> {
    this.releases++;
  }
}
