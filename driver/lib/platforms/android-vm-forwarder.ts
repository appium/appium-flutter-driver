import type {AppiumLogger} from '@appium/types';

import {errorMessage} from '../util/index.js';

interface ForwardingAdb {
  curDeviceId?: string;
  adbExec(args: string[]): Promise<string>;
  getForwardList(): Promise<string[]>;
  removePortForward(port: string): Promise<void>;
}

type Forward = {local: string; remote: string; owned: boolean};

const PORT_UNAVAILABLE = /cannot rebind\b|cannot bind listener\b/i;
const isPort = (port: string) => /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;

/** Manages a session's Dart VM forward. Other clients on this device may own any pre-existing mapping. */
export class AndroidVmForwarder {
  private current: Forward | null = null;
  private stopped = false;

  // UiAutomator2 initializes adb during native session startup.
  constructor(
    private readonly native: {adb: ForwardingAdb},
    private readonly log: AppiumLogger,
  ) {}

  public checkRunning(): void {
    if (this.stopped) {
      throw new Error('The Android session was stopped while forwarding the Dart VM service port');
    }
  }

  public async connect(remote: string, requested?: number): Promise<string> {
    this.checkRunning();
    const previous = this.current;
    if (previous) {
      const matches = (await this.deviceForwards()).get(previous.local) === previous.remote;
      this.checkRunning();
      if (matches && previous.remote === remote) {
        return previous.local;
      }
      // Claim the removal before yielding so stop() cannot remove the same port twice.
      this.current = null;
      if (matches && previous.owned) {
        await this.removeForReplacement(previous);
      }
    }

    const next = await this.allocate(remote, requested);
    if (this.stopped) {
      await this.release(next);
      this.checkRunning();
    }
    this.current = next;
    return next.local;
  }

  private async removeForReplacement(previous: Forward): Promise<void> {
    try {
      await this.native.adb.removePortForward(previous.local);
    } catch (e) {
      // The listener may disappear between the ownership check and removal.
      if (/listener 'tcp:\d+' not found/i.test(errorMessage(e))) {
        return;
      }
      if (this.stopped) {
        await this.release(previous);
      } else {
        this.current = previous;
      }
      throw e;
    }
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    const previous = this.current;
    this.current = null;
    if (previous) {
      await this.release(previous);
    }
  }

  private async release({local, remote, owned}: Forward): Promise<void> {
    if (!owned) {
      return;
    }
    try {
      if ((await this.deviceForwards()).get(local) !== remote) {
        this.log.debug(`Skipping removal of tcp:${local}. The forward is gone or has changed owners.`);
        return;
      }
    } catch (e) {
      this.log.warn(
        `Could not verify ownership of tcp:${local} after two attempts. Leaving it in place. ${errorMessage(e)}`,
      );
      return;
    }
    try {
      await this.native.adb.removePortForward(local);
    } catch (e) {
      this.log.warn(`Could not remove the port forward for ${local}: ${errorMessage(e)}`);
    }
  }

  private async deviceForwards(): Promise<Map<string, string>> {
    const {adb} = this.native;
    let lines: string[];
    try {
      lines = await adb.getForwardList();
    } catch (e) {
      this.log.debug(`Retrying ADB forward lookup. ${errorMessage(e)}`);
      lines = await adb.getForwardList();
    }
    const forwards = new Map<string, string>();
    for (const line of lines) {
      const [device, from, to] = line.trim().split(/\s+/);
      if (device === adb.curDeviceId && /^tcp:\d+$/.test(from) && /^tcp:\d+$/.test(to)) {
        forwards.set(from.slice(4), to.slice(4));
      }
    }
    return forwards;
  }

  private async allocate(remote: string, requested?: number): Promise<Forward> {
    const forward = (port: string) => {
      this.checkRunning();
      return this.native.adb.adbExec(['forward', '--no-rebind', `tcp:${port}`, `tcp:${remote}`]);
    };
    const preferred = String(requested ?? remote);
    let before: Map<string, string> | undefined;
    if (preferred !== '0') {
      try {
        await forward(preferred);
        return {local: preferred, remote, owned: true};
      } catch (err) {
        if (!PORT_UNAVAILABLE.test(errorMessage(err))) {
          throw err;
        }
        before = await this.deviceForwards();
        this.checkRunning();
        if (before.get(preferred) === remote) {
          return {local: preferred, remote, owned: false};
        }
        if (requested != null) {
          throw err;
        }
        this.log.info(`Host port ${preferred} cannot be bound. Asking ADB to allocate a Dart VM service port.`);
      }
    }

    // Some ADB versions print diagnostics around the port or return no output.
    before ??= await this.deviceForwards();
    const output = await forward('0');
    const allocated = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .findLast(isPort);
    if (allocated) {
      return {local: allocated, remote, owned: true};
    }
    const added = [...(await this.deviceForwards())].filter(
      ([local, target]) => target === remote && isPort(local) && !before.has(local),
    );
    if (added.length === 1) {
      return {local: added[0][0], remote, owned: true};
    }
    throw new Error(
      'ADB returned an invalid port for tcp:0. An unidentified forward may remain on the ADB server. ' +
        'Inspect adb forward --list and update Android SDK Platform-Tools or set appium:forwardingPort to a nonzero port.',
    );
  }
}
