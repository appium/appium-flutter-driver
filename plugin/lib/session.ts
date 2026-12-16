import type {DeviceBridge} from './device/bridge.js';
import {
  AppProcessMismatchError,
  DriverExtensionNotFoundError,
  FlutterConnectTimeoutError,
  VmConnectError,
} from './errors.js';
import type {Logger} from './types.js';
import {VmClient} from './vm/client.js';
import {type DriverRequest, sendDriverCommand} from './vm/driver-ext.js';
import {getVm, selectDriverIsolate} from './vm/isolates.js';

const DEFAULT_RETRY_INTERVAL_MS = 500;
const MAX_ATTEMPT_MS = 5000;

export interface FlutterSessionOptions {
  bridge: DeviceBridge;
  log: Logger;
  /** ms for discovery, connect, identity check and isolate selection together. */
  connectTimeout: number;
  /** VM service port on the device (pinned at launch); forwarded through the bridge. */
  devicePort?: number;
  /** A VM service URL to attach to; no forwarding. */
  vmServiceUrl?: string;
  /** Isolate that must serve the driver extension. */
  isolateId?: string;
  /** ms between connection attempts. */
  retryInterval?: number;
}

/** The session's connection to the app's Dart VM service: connects on first use, then reconnects after a loss. */
export class FlutterSession {
  private client?: VmClient;
  private isolateId?: string;
  private lastIsolateId?: string;
  private localPort?: number;
  private connecting?: Promise<void>;
  private closed = false;

  constructor(private readonly options: FlutterSessionOptions) {}

  /** The VM service URL in use, once connected. */
  get vmServiceUrl(): string | undefined {
    return this.client ? this.urlOf(this.localPort) : undefined;
  }

  get isConnected(): boolean {
    return Boolean(this.client?.isConnected);
  }

  /** Connects if needed. Concurrent callers share one attempt. */
  async ensureConnected(appId?: string): Promise<void> {
    if (this.closed) {
      throw new Error('The Flutter session is closed');
    }
    if (this.client?.isConnected && this.isolateId) {
      return;
    }
    this.connecting ??= this.connect(appId);
    try {
      await this.connecting;
    } finally {
      this.connecting = undefined;
    }
  }

  /** Sends a driver command, connecting first if needed. */
  async send(request: DriverRequest, appId?: string, timeoutMs?: number): Promise<any> {
    await this.ensureConnected(appId);
    return await sendDriverCommand(this.client as VmClient, this.isolateId as string, request, timeoutMs);
  }

  /** Calls a VM service method on the open connection. */
  async call<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    await this.ensureConnected();
    return await (this.client as VmClient).call<T>(method, params, timeoutMs);
  }

  get currentIsolateId(): string | undefined {
    return this.isolateId;
  }

  /** Ends the session: waits for a connection attempt in flight, closes the connection and removes the port forward. */
  async close(): Promise<void> {
    this.closed = true;
    await this.connecting?.catch(() => {});
    const client = this.client;
    this.client = undefined;
    this.isolateId = undefined;
    await client?.close();
    await this.options.bridge.release();
  }

  private async connect(appId?: string): Promise<void> {
    const {connectTimeout, retryInterval = DEFAULT_RETRY_INTERVAL_MS} = this.options;
    const deadline = Date.now() + connectTimeout;
    let lastError: Error | undefined;
    // What the app answered, kept while later attempts only run out of time
    let diagnosis: Error | undefined;
    do {
      if (this.closed) {
        throw new Error('The Flutter session is closed');
      }
      try {
        await this.attempt(appId, Math.min(MAX_ATTEMPT_MS, Math.max(deadline - Date.now(), 1)));
        return;
      } catch (err) {
        lastError = err as Error;
        if (lastError instanceof AppProcessMismatchError || lastError instanceof DriverExtensionNotFoundError) {
          diagnosis = lastError;
        } else if (!(lastError instanceof VmConnectError && /timed out/.test(lastError.message))) {
          diagnosis = undefined;
        }
        this.options.log.debug(`Connecting to the Dart VM service failed: ${lastError.message}`);
        await this.drop();
        if (this.closed) {
          throw lastError;
        }
      }
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(retryInterval, remaining)));
      }
    } while (Date.now() < deadline);
    throw diagnosis ?? new FlutterConnectTimeoutError(connectTimeout, lastError);
  }

  private async attempt(appId: string | undefined, timeoutMs: number): Promise<void> {
    const {bridge, vmServiceUrl, devicePort} = this.options;
    if (vmServiceUrl === undefined) {
      if (devicePort === undefined) {
        throw new Error('Neither a VM service port nor a VM service URL is known');
      }
      // Forwarding again is cheap and brings back a forward that a restarted adb server or device dropped
      this.localPort = await bridge.forward(devicePort);
    }
    const client = await VmClient.connect(this.urlOf(this.localPort), {connectTimeout: timeoutMs});
    this.client = client;
    const vm = await getVm(client, timeoutMs);
    if (appId && typeof vm.pid === 'number') {
      const pids = await bridge.appPids(appId);
      if (!pids.includes(vm.pid)) {
        throw new AppProcessMismatchError(appId, vm.pid, pids);
      }
    } else if (!appId) {
      this.options.log.warn('The app id is unknown, so the Dart VM service cannot be checked to belong to the app');
    }
    this.isolateId = await selectDriverIsolate(client, {
      required: this.options.isolateId,
      preferred: this.lastIsolateId,
      timeout: timeoutMs,
    });
    this.lastIsolateId = this.isolateId;
    if (this.closed) {
      throw new Error('The Flutter session is closed');
    }
    client.onClose(() => {
      if (this.client === client) {
        this.client = undefined;
        this.isolateId = undefined;
      }
    });
  }

  private async drop(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    this.isolateId = undefined;
    await client?.close();
  }

  private urlOf(localPort: number | undefined): string {
    return this.options.vmServiceUrl ?? `ws://127.0.0.1:${localPort}/ws`;
  }
}
