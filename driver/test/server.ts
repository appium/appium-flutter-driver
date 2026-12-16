import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import type {AddressInfo} from 'node:net';

import {WebSocketServer, type WebSocket} from 'ws';

export function tcpPort(server: {address(): AddressInfo | string | null}): number {
  const address = server.address();
  assert.ok(address && typeof address === 'object', 'expected a listening TCP server');
  return address.port;
}

/** Like the Appium logger: `errorWithException` logs and returns the error for the caller to throw. */
export const noopLog = {
  info() {},
  debug() {},
  warn() {},
  error() {},
  errorWithException: (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
};

type Handler = (params: any, socket: WebSocket) => unknown;

/** A fake Dart VM service on `/ws`: answers the JSON-RPC requests of the registered methods. Emits `listening` and `connection`. */
export class FakeVmService extends EventEmitter {
  readonly wss: WebSocketServer;
  private readonly handlers = new Map<string, Handler>();

  constructor(options: {host: string; port: number}) {
    super();
    this.wss = new WebSocketServer({...options, path: '/ws'});
    this.wss.on('listening', () => this.emit('listening'));
    this.wss.on('connection', (socket, request) => {
      socket.on('message', (data) => void this.answer(socket, data.toString()));
      this.emit('connection', socket, request);
    });
  }

  /** Answers `method` with the result of the handler; a handler that throws answers with a JSON-RPC error. */
  register(method: string, handler: Handler): void {
    this.handlers.set(method, handler);
  }

  /** Closes the server; the connections that are still open are dropped. */
  async close(): Promise<void> {
    for (const client of this.wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  private async answer(socket: WebSocket, data: string): Promise<void> {
    let request: {id?: number; method?: string; params?: unknown};
    try {
      request = JSON.parse(data);
    } catch {
      return;
    }
    const {id, method, params} = request;
    if (id === undefined) {
      return;
    }
    const handler = this.handlers.get(String(method));
    let reply: object;
    if (!handler) {
      reply = {error: {code: -32601, message: 'Method not found'}};
    } else {
      try {
        reply = {result: await handler(params, socket)};
      } catch (err) {
        reply = {error: {code: -32000, message: (err as Error).message}};
      }
    }
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({jsonrpc: '2.0', id, ...reply}));
    }
  }
}
