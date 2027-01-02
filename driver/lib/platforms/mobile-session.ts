import type {AppiumLogger} from '@appium/types';

import {errorMessage} from '../util/index.js';
import type {LogMonitor} from '../vm/log-monitor.js';
import {MobileVmTransport} from './mobile-vm-transport.js';
import type {NativeDriver, PlatformHost} from './platform.js';

const ROLLBACK_STEP_TIMEOUT_MS = 10000;

/** Forwards the server's insecure-feature settings to the native driver before it starts a session. */
export function forwardSecuritySettings(
  native: NativeDriver,
  host: Pick<PlatformHost, 'relaxedSecurityEnabled' | 'denyInsecure' | 'allowInsecure'>,
): void {
  native.relaxedSecurityEnabled = Boolean(host.relaxedSecurityEnabled);
  native.denyInsecure = host.denyInsecure ?? [];
  native.allowInsecure = host.allowInsecure ?? [];
}

/** What the mobile platform sessions share: the native driver, the capabilities and the device log monitor. */
export abstract class MobileSession<T extends NativeDriver = NativeDriver> {
  public readonly unsupportedCommands: ReadonlySet<string> = new Set();
  public abstract readonly label: string;
  public logMonitor: LogMonitor | null = null;
  public vmServiceUrl: string | null = null;
  public readonly transport: MobileVmTransport;

  constructor(
    public readonly native: T,
    protected readonly caps: Record<string, any>,
    protected readonly log: AppiumLogger,
  ) {
    this.transport = new MobileVmTransport(log);
  }

  /** Release platform resources while the native driver is still available. */
  public abstract stop(): Promise<void>;

  /** @internal On startup failure only, stop platform resources then delete any successfully started native session. */
  public async rollbackStart(nativeStarted: boolean): Promise<void> {
    await this.rollbackStep('stop the platform session', () => this.stop());
    if (nativeStarted) {
      await this.rollbackStep('delete the native session', () => this.native.deleteSession());
    }
  }

  /** Stops the device log monitor and its trigger. */
  protected stopLogMonitor(): void {
    this.logMonitor?.stop();
    this.logMonitor = null;
    (this.native as {eventEmitter?: {removeAllListeners(name: string): unknown}}).eventEmitter?.removeAllListeners(
      'syslogStarted',
    );
  }

  private async rollbackStep(action: string, cleanup: () => Promise<unknown>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          this.log.warn(
            `Rollback step to ${action} is still running after ${ROLLBACK_STEP_TIMEOUT_MS} ms and will continue in the background`,
          );
          resolve();
        }, ROLLBACK_STEP_TIMEOUT_MS);
      });
      await Promise.race([cleanup(), timeout]);
    } catch (error) {
      this.log.warn(`Could not ${action}: ${errorMessage(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
