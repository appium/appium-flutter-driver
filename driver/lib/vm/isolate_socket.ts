import {EventEmitter} from 'node:events';

import {errors} from 'appium/driver.js';
import WebSocket from 'ws';

interface IsolateRef {
  name: string;
  id: string | number;
  isolateGroupId?: string;
}

/** Dart VM Service object IDs include the isolates/ prefix. */
export function normalizeIsolateId(id: string | number): string {
  return /^\d+$/.test(String(id)) ? `isolates/${id}` : String(id);
}

export interface VMInfo {
  isolates?: IsolateRef[];
}

/** Metadata RPCs bound to a single connection, available before public commands resume. */
export type IsolateDiscovery = Pick<IsolateSocket, 'getVM' | 'getIsolate'>;

export interface IsolateInfo {
  extensionRPCs?: string[] | null;
}

/**
 * Thrown when the Dart VM connection drops before a call got its reply, or when a call is made
 * while the connection is down.
 */
export class DartVmConnectionClosedError extends Error {
  constructor(message = `The Dart VM connection was closed before it replied`) {
    super(message);
    this.name = `DartVmConnectionClosedError`;
  }
}

interface ExecuteArgs {
  command: string;
  [key: string]: any;
}

/** A call got no reply within its timeout. */
export class ReplyTimeoutError extends Error {
  constructor(message = 'reply timeout') {
    super(message);
    this.name = 'ReplyTimeoutError';
  }
}

/** How the connection is retried after it drops unexpectedly. */
const RECONNECT_INTERVAL_MS = 1000;
const MAX_RECONNECTS = 5;
const DISCOVERY_RPC_TIMEOUT_MS = 3000;

interface PendingCall {
  resolve: (value: any) => void;
  reject: (reason: unknown) => void;
  timer?: NodeJS.Timeout;
}

/**
 * A JSON-RPC 2.0 client of the Dart VM Service. Emits `open`, `error` (`{message, error}`) and `close` (code).
 * A connection that drops is reopened up to {@link MAX_RECONNECTS} times, unless {@link IsolateSocket.dispose} was called.
 */
export class IsolateSocket extends EventEmitter {
  public isolateId: number | string = 0;
  /**
   * Return the selected isolate ID before reopening. Rejection closes this connection
   * and spends a retry. Without a hook, the socket reopens immediately.
   */
  public onReconnect?: (discovery: IsolateDiscovery) => Promise<string | number>;

  private transportErrorCode?: string;
  private closeCode?: number;
  private ws!: WebSocket;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;
  private disposed = false;
  private reconnects = 0;
  private recovering = false;
  /** Whether the current connection has been open: the causes of a failed reconnect are not recorded. */
  private opened = false;
  private reconnectTimer?: NodeJS.Timeout;

  /** @throws If the address is not a valid WebSocket URL. */
  constructor(private readonly address: string) {
    super();
    this.on('error', this.recordTransportError);
    this.connect();
  }

  /** Fail fast during rediscovery. Client RPCs are never queued or replayed on a replacement connection. */
  public async call(method: string, params?: object, replyTimeout?: number): Promise<any> {
    if (this.recovering) {
      throw new DartVmConnectionClosedError(`The Dart VM is rediscovering isolates${this.disconnectDetails}`);
    }
    return this.request(this.ws, method, params, replyTimeout);
  }

  get disconnectDetails(): string {
    const details: string[] = [];
    if (this.transportErrorCode) {
      details.push(this.transportErrorCode);
    }
    if (Number.isInteger(this.closeCode)) {
      details.push(`WebSocket close ${this.closeCode}`);
    }
    return details.length ? ` (${details.join(', ')})` : '';
  }

  public async getVM(): Promise<VMInfo | null> {
    return this.call(`getVM`);
  }

  public async getIsolate(isolateId: string | number): Promise<IsolateInfo | null> {
    return this.call(`getIsolate`, {isolateId: `${isolateId}`});
  }

  public async executeSocketCommand(args: ExecuteArgs, replyTimeout?: number) {
    try {
      return (await this.call('ext.flutter.driver', {...args, isolateId: this.isolateId}, replyTimeout)) as {
        isError: boolean;
        response: any;
      };
    } catch (err) {
      if (replyTimeout !== undefined && err instanceof ReplyTimeoutError) {
        throw new errors.TimeoutError(`No Dart VM reply to ${args.command} within ${replyTimeout} ms`);
      }
      throw err;
    }
  }

  /** Whether the transport is open, even if isolate discovery is still running. */
  public get isOpen(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  /** Whether the connection is open and any reconnect discovery has finished. */
  public get isConnected(): boolean {
    return !this.recovering && this.isOpen;
  }

  /** True after disposal or after the last reconnect attempt has actually failed. */
  public get isTerminal(): boolean {
    return this.disposed;
  }

  /** Closes the connection for good, without reconnecting, and fails the pending calls. */
  public dispose(): void {
    this.disposed = true;
    clearTimeout(this.reconnectTimer);
    this.removeListener('error', this.recordTransportError);
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    } else if (this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.terminate();
    }
    this.rejectPendingCalls();
  }

  /** Same as {@link IsolateSocket.dispose}. */
  public close(): void {
    this.dispose();
  }

  private async request(ws: WebSocket, method: string, params?: object, replyTimeout?: number): Promise<any> {
    if (ws !== this.ws || this.disposed || ws.readyState !== WebSocket.OPEN) {
      throw new DartVmConnectionClosedError(`The Dart VM connection is closed${this.disconnectDetails}`);
    }
    const id = this.nextId++;
    return await new Promise((resolve, reject) => {
      const timer =
        replyTimeout === undefined
          ? undefined
          : setTimeout(() => {
              this.pending.delete(id);
              reject(new ReplyTimeoutError(`No reply to ${method} within ${replyTimeout} ms`));
            }, replyTimeout);
      this.pending.set(id, {resolve, reject, timer});
      ws.send(JSON.stringify({jsonrpc: '2.0', method, params, id}), (err) => {
        if (err) {
          this.settle(id)?.reject(err);
        }
      });
    });
  }

  private async rediscover(ws: WebSocket, discover: NonNullable<IsolateSocket['onReconnect']>) {
    this.recovering = true;
    try {
      const id = await discover({
        getVM: () => this.request(ws, 'getVM', undefined, DISCOVERY_RPC_TIMEOUT_MS),
        getIsolate: (isolateId) =>
          this.request(ws, 'getIsolate', {isolateId: String(isolateId)}, DISCOVERY_RPC_TIMEOUT_MS),
      });
      if (ws === this.ws && !this.disposed && ws.readyState === WebSocket.OPEN) {
        this.isolateId = id;
        return true;
      }
    } catch {
      // The discovery owner logs the failure before rejecting.
      ws.terminate();
    } finally {
      if (ws === this.ws) {
        this.recovering = false;
      }
    }
    return false;
  }

  private connect() {
    const ws = new WebSocket(this.address);
    this.recovering = false;
    this.ws = ws;
    ws.on('open', async () => {
      if (this.reconnects && this.onReconnect && !(await this.rediscover(ws, this.onReconnect))) {
        return;
      }
      if (this.disposed || ws !== this.ws || !this.isConnected) {
        return;
      }
      this.transportErrorCode = undefined;
      this.closeCode = undefined;
      this.reconnects = 0;
      this.opened = true;
      try {
        this.emit('open');
      } catch (error) {
        // The internal transport error recorder does not report listener failures.
        if (this.listeners('error').some((listener) => listener !== this.recordTransportError)) {
          this.emit('error', {message: String(error), error});
        } else {
          process.emitWarning(`Dart VM open listener failed: ${String(error)}`);
        }
      }
    });
    ws.on('message', (data) => this.onMessage(data));
    // An error is reported to the listeners only: a disposed socket must not throw for a late one
    ws.on('error', (error: NodeJS.ErrnoException) => {
      if (this.listenerCount('error') > 0) {
        this.emit('error', {message: error.message, error});
      }
    });
    ws.on('close', (code) => {
      if (ws !== this.ws) {
        return;
      }
      // A failed reconnect says nothing new: keep the cause of the drop it follows
      const failedReconnect = !this.opened && this.reconnects > 0;
      this.opened = false;
      this.recovering = false;
      this.closeCode = failedReconnect ? this.closeCode : code;
      this.rejectPendingCalls();
      if (!failedReconnect) {
        this.emit('close', code);
      }
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect() {
    if (this.disposed) {
      return;
    }
    if (this.reconnects >= MAX_RECONNECTS) {
      this.dispose();
      return;
    }
    this.reconnects++;
    this.reconnectTimer = setTimeout(() => {
      if (!this.disposed) {
        this.connect();
      }
    }, RECONNECT_INTERVAL_MS);
    this.reconnectTimer.unref();
  }

  private onMessage(data: WebSocket.RawData) {
    let message: {id?: number; result?: unknown; error?: unknown} | null;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    // Any JSON value is valid: only an object with a numeric id is a reply
    if (message === null || typeof message !== 'object' || typeof message.id !== 'number') {
      return;
    }
    const call = this.settle(message.id);
    if (!call) {
      return;
    }
    if (message.error !== undefined) {
      call.reject(message.error);
    } else {
      call.resolve(message.result);
    }
  }

  /** Takes a pending call out of the queue and stops its timer. */
  private settle(id: number): PendingCall | undefined {
    const call = this.pending.get(id);
    if (call) {
      clearTimeout(call.timer);
      this.pending.delete(id);
    }
    return call;
  }

  private recordTransportError = (event: {error?: NodeJS.ErrnoException; code?: string}) => {
    const code = event.error?.code ?? event.code;
    if (this.opened && typeof code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(code)) {
      this.transportErrorCode = code;
    }
  };

  private rejectPendingCalls() {
    for (const id of [...this.pending.keys()]) {
      this.settle(id)?.reject(
        new DartVmConnectionClosedError(`The Dart VM connection was closed before it replied${this.disconnectDetails}`),
      );
    }
  }
}
