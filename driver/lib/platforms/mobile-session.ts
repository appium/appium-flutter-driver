import type {AppiumLogger} from '@appium/types';

import {errorMessage} from '../util/index.js';
import type {LogMonitor} from '../vm/log-monitor.js';
import {MobileVmTransport} from './mobile-vm-transport.js';
import type {NativeDriver} from './platform.js';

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

  public abstract stop(): Promise<void>;

  /** Until start returns, the parent driver cannot delete the native session. */
  public async rollbackStart(nativeStarted: boolean): Promise<void> {
    try {
      await this.stop();
    } catch (error) {
      this.log.warn(`Could not stop the platform session: ${errorMessage(error)}`);
    }
    if (nativeStarted) {
      try {
        await this.native.deleteSession();
      } catch (error) {
        this.log.warn(`Could not delete the native session: ${errorMessage(error)}`);
      }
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
}
