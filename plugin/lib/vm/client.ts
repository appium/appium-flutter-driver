import {WebSocket} from 'ws';

import {VmConnectError, VmConnectionClosedError, VmRequestTimeoutError, VmRpcError} from '../errors.js';

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
/** The longest delay setTimeout accepts; larger values fire at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** Parameters of a VM service request. */
export type VmParams = Record<string, unknown>;

/** A VM service notification (a message without an id), such as a stream event. */
export interface VmEvent {
  /** Name of the notification. */
  method: string;
  /** Its parameters. */
  params?: VmParams;
}

/** Time limits of a {@link VmClient}. */
export interface VmClientOptions {
  /** ms to open the socket. */
  connectTimeout?: number;
  /** Default ms to wait for a reply. */
  requestTimeout?: number;
}

interface Pending {
  method: string;
  timeoutMs: number;
  timer: NodeJS.Timeout;
  resolve: (value: any) => void;
  reject: (error: Error) => void;
}

/**
 * JSON-RPC 2.0 client for the Dart VM service. Every request has a deadline, a closed connection fails
 * the pending requests, and there is no automatic reconnect: callers open a new client.
 */
export class VmClient {
  private readonly pending = new Map<number, Pending>();
  private readonly closeListeners = new Set<(error: VmConnectionClosedError) => void>();
  private readonly eventListeners = new Set<(event: VmEvent) => void>();
  private nextId = 0;
  private closed?: VmConnectionClosedError;
  private transportError?: string;

  private constructor(
    private readonly socket: WebSocket,
    private readonly requestTimeout: number,
  ) {
    socket.on('message', (raw) =>
      this.onMessage(Array.isArray(raw) ? Buffer.concat(raw).toString() : Buffer.from(raw as Buffer).toString()),
    );
    socket.on('error', (err: NodeJS.ErrnoException) => {
      this.transportError ??= err.code;
    });
    socket.on('close', (code) => this.handleClose(code));
  }

  /** Opens a connection to `url` (`ws://host:port/<auth code>/ws`). */
  static async connect(url: string, options: VmClientOptions = {}): Promise<VmClient> {
    const {connectTimeout = DEFAULT_CONNECT_TIMEOUT_MS, requestTimeout = DEFAULT_REQUEST_TIMEOUT_MS} = options;
    // The path carries the auth code, so only the host appears in errors
    const host = URL.canParse(url) ? new URL(url).host : '(invalid URL)';
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      throw new VmConnectError(host, 'invalid URL');
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => fail('timed out'), connectTimeout);
      const fail = (reason: string) => {
        clearTimeout(timer);
        socket.removeAllListeners();
        socket.on('error', () => {});
        socket.terminate();
        reject(new VmConnectError(host, reason));
      };
      socket.once('open', () => {
        clearTimeout(timer);
        socket.removeAllListeners();
        resolve();
      });
      socket.once('error', (err: NodeJS.ErrnoException) => {
        const status = /^Unexpected server response: \d{3}\b/.exec(err.message)?.[0];
        fail(status ?? err.code ?? 'connection failed');
      });
      socket.once('close', () => fail('closed during the handshake'));
    });
    return new VmClient(socket, requestTimeout);
  }

  /** Whether the connection is open. */
  get isConnected(): boolean {
    return !this.closed && this.socket.readyState === WebSocket.OPEN;
  }

  /** Sends a request and resolves with its `result`. */
  async call<T = any>(method: string, params: VmParams = {}, timeoutMs = this.requestTimeout): Promise<T> {
    if (!this.isConnected) {
      throw this.closed ?? new VmConnectionClosedError();
    }
    const id = ++this.nextId;
    // Serialize before registering the request: a failure must not leave a pending entry and a timer behind
    const payload = JSON.stringify({jsonrpc: '2.0', id, method, params});
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(id);
          reject(new VmRequestTimeoutError(method, timeoutMs));
        },
        Math.min(timeoutMs, MAX_TIMEOUT_MS),
      );
      this.pending.set(id, {method, timeoutMs, timer, resolve, reject});
      this.socket.send(payload, (err) => {
        if (err) {
          this.settle(id, (p) => p.reject(new VmConnectionClosedError(this.details())));
        }
      });
    });
  }

  /** Listens for notifications; returns a function that stops listening. */
  onEvent(listener: (event: VmEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** Listens for the connection ending (also when this side closes it); returns a function that stops listening. */
  onClose(listener: (error: VmConnectionClosedError) => void): () => void {
    if (this.closed) {
      const error = this.closed;
      let cancelled = false;
      queueMicrotask(() => cancelled || safely(() => listener(error)));
      return () => {
        cancelled = true;
        return true;
      };
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  /** Closes the connection and fails the pending requests. Safe to call more than once. */
  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) {
      return;
    }
    const closed = new Promise<void>((resolve) => this.socket.once('close', () => resolve()));
    this.socket.terminate();
    await closed;
  }

  private onMessage(raw: string): void {
    let message: {id?: number; method?: string; params?: VmParams; result?: unknown; error?: any} | null;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null) {
      return;
    }
    // A message with a method is a notification (or a request from the VM), never a reply to one of ours
    if (typeof message.method === 'string') {
      const event = {method: message.method, params: message.params};
      for (const listener of this.eventListeners) {
        safely(() => listener(event));
      }
      return;
    }
    if (typeof message.id !== 'number') {
      return;
    }
    this.settle(message.id, (p) => {
      if (message.error) {
        p.reject(new VmRpcError(message.error.code, message.error.message, message.error.data));
      } else {
        p.resolve(message.result);
      }
    });
  }

  private handleClose(code: number): void {
    const error = new VmConnectionClosedError(this.details(code));
    this.closed = error;
    for (const id of this.pending.keys()) {
      this.settle(id, (p) => p.reject(error));
    }
    for (const listener of this.closeListeners) {
      safely(() => listener(error));
    }
  }

  private settle(id: number, finish: (pending: Pending) => void): void {
    const pending = this.pending.get(id);
    if (pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      finish(pending);
    }
  }

  private details(code?: number): string {
    const parts = [this.transportError, code === undefined ? undefined : `WebSocket close ${code}`];
    const text = parts.filter(Boolean).join(', ');
    return text ? ` (${text})` : '';
  }
}

/** Runs a listener so that one that throws cannot break the socket handlers or the other listeners. */
function safely(run: () => void): void {
  try {
    run();
  } catch {
    // A listener's failure is its own business
  }
}
