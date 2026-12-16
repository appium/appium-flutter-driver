import type {DeviceBridge} from './device/bridge.js';
import {
  AppProcessMismatchError,
  DriverExtensionNotFoundError,
  FlutterConnectTimeoutError,
  VmConnectError,
  VmRequestTimeoutError,
} from './errors.js';
import type {Logger} from './types.js';
import {VmClient} from './vm/client.js';
import {type DriverReply, type DriverRequest, requestDriver, sendDriverCommand} from './vm/driver-ext.js';
import {getVm, selectDriverIsolate} from './vm/isolates.js';

const DEFAULT_RETRY_INTERVAL_MS = 500;
const MAX_ATTEMPT_MS = 5000;

/** What a {@link FlutterSession} is made of. */
export interface FlutterSessionOptions {
  /** Device access: port forwarding and the process lookup. */
  bridge: DeviceBridge;
  /** Where the session logs to. */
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
  /** The isolate the options require, until a command chooses another. */
  private requiredIsolateId?: string;
  /** The app id of the latest connection, kept for reconnects that do not name it. */
  private appId?: string;
  private localPort?: number;
  private connecting?: Promise<void>;
  private closed = false;

  constructor(private readonly options: FlutterSessionOptions) {
    this.requiredIsolateId = options.isolateId;
  }

  /** The VM service URL in use, once connected. */
  get vmServiceUrl(): string | undefined {
    return this.client ? this.urlOf(this.localPort) : undefined;
  }

  /** Whether the connection to the VM service is open right now. */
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
    this.appId = appId ?? this.appId;
    this.connecting ??= this.connect(this.appId);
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

  /** Like {@link send}, but returns the extension's whole reply instead of failing when it reports an error. */
  async sendRaw(request: DriverRequest, appId?: string, timeoutMs?: number): Promise<DriverReply> {
    await this.ensureConnected(appId);
    return await requestDriver(this.client as VmClient, this.isolateId as string, request, timeoutMs);
  }

  /** Calls a VM service method on the open connection. */
  async call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.ensureConnected();
    return await (this.client as VmClient).call<T>(method, params);
  }

  /** The isolate the commands go to, once connected. */
  get currentIsolateId(): string | undefined {
    return this.isolateId;
  }

  /** Drops the connection and connects again, which also selects the isolate anew. */
  async reconnect(): Promise<void> {
    await this.connecting?.catch(() => {});
    await this.drop();
    await this.ensureConnected();
  }

  /**
   * Sends the driver commands to this isolate from now on, also after a reconnect (it replaces the `isolateId` option).
   * @param isolateId The isolate's id.
   */
  useIsolate(isolateId: string): void {
    this.isolateId = isolateId;
    this.lastIsolateId = isolateId;
    this.requiredIsolateId = undefined;
  }

  /** The VM service port the app is launched with (pinned at session start), if the plugin pinned one. */
  get devicePort(): number | undefined {
    return this.options.devicePort;
  }

  /** Whether the device bridge can start the app itself (see {@link launch}). */
  get canLaunch(): boolean {
    return this.options.bridge.launch !== undefined;
  }

  /**
   * Starts or brings forward the app through the device, with extra start arguments.
   * @param appId The app's package.
   * @param intentArguments Extra arguments of the start intent.
   */
  async launch(appId: string, intentArguments: string): Promise<void> {
    if (!this.options.bridge.launch) {
      throw new Error('This device cannot start the app itself');
    }
    await this.options.bridge.launch(appId, intentArguments);
  }

  /** Ends the session: waits for a connection attempt in flight, closes the connection and removes the port forward. */
  async close(): Promise<void> {
    this.closed = true;
    await this.connecting?.catch(() => {});
    await this.drop();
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
        await this.attempt(appId, Math.min(deadline, Date.now() + MAX_ATTEMPT_MS));
        return;
      } catch (err) {
        lastError = err as Error;
        if (lastError instanceof AppProcessMismatchError || lastError instanceof DriverExtensionNotFoundError) {
          diagnosis = lastError;
        } else if (!isTimeout(lastError)) {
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

  /** One try; every step, device calls included, must be done by `deadline` (ms since the epoch). */
  private async attempt(appId: string | undefined, deadline: number): Promise<void> {
    const left = () => Math.max(deadline - Date.now(), 1);
    const {bridge, vmServiceUrl, devicePort} = this.options;
    if (vmServiceUrl === undefined) {
      if (devicePort === undefined) {
        throw new Error('Neither a VM service port nor a VM service URL is known');
      }
      // Forwarding again is cheap and brings back a forward that a restarted adb server or device dropped
      this.localPort = await within(deadline, 'the port forward', bridge.forward(devicePort));
    }
    const client = await VmClient.connect(this.urlOf(this.localPort), {connectTimeout: left()});
    this.client = client;
    const vm = await getVm(client, left());
    if (appId && typeof vm.pid === 'number') {
      const pids = await within(deadline, 'the process lookup', bridge.appPids(appId));
      if (!pids.includes(vm.pid)) {
        throw new AppProcessMismatchError(appId, vm.pid, pids);
      }
    } else if (!appId) {
      this.options.log.warn('The app id is unknown, so the Dart VM service cannot be checked to belong to the app');
    }
    this.isolateId = await selectDriverIsolate(client, {
      required: this.requiredIsolateId,
      preferred: this.lastIsolateId,
      deadline,
      vm,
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

/** Whether the failure only says that time ran out, which tells nothing about the app. */
function isTimeout(err: Error): boolean {
  return err instanceof VmRequestTimeoutError || (err instanceof VmConnectError && /timed out/.test(err.message));
}

/** Waits for `work`, but not past `deadline` (ms since the epoch). */
async function within<T>(deadline: number, what: string, work: Promise<T>): Promise<T> {
  const ms = Math.max(deadline - Date.now(), 1);
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new VmRequestTimeoutError(what, ms)), ms);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}
