import {once} from 'node:events';
import type {AddressInfo} from 'node:net';

import {WebSocket, WebSocketServer} from 'ws';

type Params = Record<string, any>;
/** Answers one VM service request (sync or async); a thrown {@link RpcError} becomes a JSON-RPC error reply. */
export type Handler = (params: Params, request: VmRequest) => unknown;

/** A request the fake VM received. */
export interface VmRequest {
  method: string;
  params: Params;
}

/** JSON-RPC error reply. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface FakeVmOptions {
  pid?: number;
  /** Isolates the VM reports; each answers `getIsolate` with the Flutter driver extension unless listed in `noDriver`. */
  isolates?: string[];
  noDriver?: string[];
  /** Path the service listens on: `/ws` when auth codes are disabled, else `/<authCode>/ws`. */
  path?: string;
}

/** A fake Dart VM service (ws JSON-RPC) with scripted replies; can delay, drop connections and "restart" the app. */
export class FakeVm {
  readonly requests: VmRequest[] = [];
  pid: number;
  isolates: string[];
  /** Milliseconds every reply is held back. */
  delay = 0;
  /** While set, new connections are refused, as before the app's engine listens; the port stays ours. */
  refusing = false;
  private readonly noDriver: Set<string>;
  private readonly handlers = new Map<string, Handler>();
  private readonly path: string;
  private server?: WebSocketServer;
  private port = 0;

  constructor({pid = 4242, isolates = ['isolates/1'], noDriver = [], path = '/ws'}: FakeVmOptions = {}) {
    this.pid = pid;
    this.isolates = isolates;
    this.noDriver = new Set(noDriver);
    this.path = path;
  }

  /** Starts listening on `port` (a free one by default). */
  async start(port = 0): Promise<this> {
    const server = new WebSocketServer({host: '127.0.0.1', port, path: this.path, verifyClient: () => !this.refusing});
    await once(server, 'listening');
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    server.on('connection', (socket) => {
      socket.on('message', (raw) => void this.answer(socket, raw.toString()).catch(() => socket.terminate()));
    });
    return this;
  }

  get url(): string {
    return `ws://127.0.0.1:${this.port}${this.path}`;
  }

  /** Clients connected right now. */
  get connectionCount(): number {
    return this.server?.clients.size ?? 0;
  }

  get listeningPort(): number {
    return this.port;
  }

  /** Scripts the answer to a VM service method, e.g. `ext.flutter.driver`. */
  on(method: string, handler: Handler): this {
    this.handlers.set(method, handler);
    return this;
  }

  /** Scripts the answer to one Flutter driver command (`params.command`). */
  onDriver(command: string, handler: Handler): this {
    return this.on(`ext.flutter.driver:${command}`, handler);
  }

  /** Requests received for `method`. */
  received(method: string): VmRequest[] {
    return this.requests.filter((r) => r.method === method);
  }

  /** Sends a notification (a message without an id) to every client, such as a stream event. */
  notify(method: string, params: Params): void {
    for (const socket of this.server?.clients ?? []) {
      socket.send(JSON.stringify({jsonrpc: '2.0', method, params}));
    }
  }

  /** Sends a raw frame to every client. */
  sendRaw(frame: string): void {
    for (const socket of this.server?.clients ?? []) {
      socket.send(frame);
    }
  }

  /** Closes every connection, as when the app dies; the server keeps listening. */
  drop(): void {
    for (const socket of this.server?.clients ?? []) {
      socket.terminate();
    }
  }

  /** Simulates an app restart on the same port: new pid and isolates, connections closed. */
  restart(pid: number, isolates: string[]): void {
    this.pid = pid;
    this.isolates = isolates;
    this.drop();
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) {
      return;
    }
    // Drop the clients while the server is still set, or close() waits for them
    this.drop();
    this.server = undefined;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async answer(socket: WebSocket, raw: string): Promise<void> {
    let parsed: {id: number; method: string; params?: Params};
    try {
      parsed = JSON.parse(raw);
    } catch {
      socket.send(JSON.stringify({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}}));
      return;
    }
    const {id, method, params = {}} = parsed;
    const request = {method, params};
    this.requests.push(request);
    if (this.delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delay));
    }
    let reply: Record<string, unknown>;
    try {
      reply = {jsonrpc: '2.0', id, result: await this.resultFor(request)};
    } catch (err) {
      const error =
        err instanceof RpcError ? {code: err.code, message: err.message} : {code: -32000, message: String(err)};
      reply = {jsonrpc: '2.0', id, error};
    }
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(reply));
    }
  }

  private async resultFor(request: VmRequest): Promise<unknown> {
    const {method, params} = request;
    const scripted =
      method === 'ext.flutter.driver'
        ? (this.handlers.get(`ext.flutter.driver:${params.command}`) ?? this.handlers.get(method))
        : this.handlers.get(method);
    if (scripted) {
      return await scripted(params, request);
    }
    switch (method) {
      case 'getVM':
        return {type: 'VM', name: 'vm', pid: this.pid, isolates: this.isolates.map((id) => ({type: '@Isolate', id}))};
      case 'getIsolate':
        return {
          type: 'Isolate',
          id: params.isolateId,
          extensionRPCs: this.noDriver.has(params.isolateId) ? [] : ['ext.flutter.driver'],
        };
      case 'streamListen':
        return {type: 'Success'};
      default:
        throw new RpcError(-32601, `Method not found: ${method}`);
    }
  }
}
