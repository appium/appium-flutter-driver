import type {AppiumLogger} from '@appium/types';

import type {LogMonitor} from '../sessions/log-monitor.js';
import type {NativeDriver} from './platform.js';

/** What the mobile platform sessions share: the native driver, the capabilities and the device log monitor. */
export abstract class MobileSession<T extends NativeDriver = NativeDriver> {
  public readonly vmOnly = false;
  public readonly unsupportedCommands: ReadonlySet<string> = new Set();
  public abstract readonly label: string;
  public logMonitor: LogMonitor | null = null;
  public vmServiceUrl: string | null = null;

  constructor(
    public readonly native: T,
    protected readonly caps: Record<string, any>,
    protected readonly log: AppiumLogger,
  ) {}

  /** Stops the device log monitor and its trigger. */
  protected stopLogMonitor(): void {
    this.logMonitor?.stop();
    this.logMonitor = null;
    (this.native as {eventEmitter?: {removeAllListeners(name: string): unknown}}).eventEmitter?.removeAllListeners(
      'syslogStarted',
    );
  }
}
