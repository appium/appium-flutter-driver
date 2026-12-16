import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

import type {DeviceBridge} from './bridge.js';

const SIMCTL_TIMEOUT_MS = 20_000;
const execFileAsync = promisify(execFile);

/** Runs `xcrun simctl <args>` and returns its output. */
export type Simctl = (args: string[]) => Promise<string>;

/** What a {@link SimulatorBridge} needs. */
interface SimulatorBridgeOptions {
  /** UDID of the simulator. */
  udid: string;
  /** Runs `simctl`; the installed one by default. */
  simctl?: Simctl;
}

/** iOS simulator access: it shares the loopback interface with this host, so there is nothing to forward. */
export class SimulatorBridge implements DeviceBridge {
  private readonly simctl: Simctl;

  constructor(private readonly options: SimulatorBridgeOptions) {
    this.simctl = options.simctl ?? runSimctl;
  }

  /** The VM service listens on this host's loopback already: the port is its own local port. */
  async forward(devicePort: number): Promise<number> {
    return devicePort;
  }

  /** The ids of the processes of the app, from the simulator's launch services. */
  async appPids(appId: string): Promise<number[]> {
    return parseAppPids(await this.simctl(['spawn', this.options.udid, 'launchctl', 'list']), appId);
  }

  /** Nothing was set up. */
  async release(): Promise<void> {}
}

/**
 * Whether the UDID belongs to an iOS simulator known to this host.
 * @param udid The device's UDID.
 * @param simctl Runs `simctl`; the installed one by default.
 */
export async function isSimulator(udid: string, simctl: Simctl = runSimctl): Promise<boolean> {
  const {devices} = JSON.parse(await simctl(['list', 'devices', '--json'])) as {
    devices?: Record<string, Array<{udid?: string}>>;
  };
  return Object.values(devices ?? {}).some((list) => list.some((device) => device.udid === udid));
}

/**
 * Process ids of an app in the output of `launchctl list` (`PID Status Label`, with a label like
 * `UIKitApplication:<bundle id>[<instance>][<flags>]`). Apps that are not running have `-` for the id.
 */
function parseAppPids(output: string, appId: string): number[] {
  const prefix = `UIKitApplication:${appId}[`;
  const pids: number[] = [];
  for (const line of output.split('\n')) {
    const [pid, , label] = line.trim().split(/\s+/);
    if (label?.startsWith(prefix) && /^\d+$/.test(pid)) {
      pids.push(Number(pid));
    }
  }
  return pids;
}

async function runSimctl(args: string[]): Promise<string> {
  try {
    const {stdout} = await execFileAsync('xcrun', ['simctl', ...args], {
      timeout: SIMCTL_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    throw new Error(`'xcrun simctl ${args.join(' ')}' failed: ${(err as Error).message}`, {cause: err});
  }
}
