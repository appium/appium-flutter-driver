import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import type {AddressInfo} from 'node:net';

import type {AppiumLogger} from '@appium/types';
import {WebSocketServer, type WebSocket} from 'ws';

import type {FlutterDriverHost} from '../lib/driver-host.js';
import {ChromiumTransport} from '../lib/platforms/chromium-transport.js';
import {DesktopVmTransport} from '../lib/platforms/desktop-vm-transport.js';
import {MobileVmTransport} from '../lib/platforms/mobile-vm-transport.js';
import type {VmTransport} from '../lib/vm/vm-transport.js';

export function tcpPort(server: {address(): AddressInfo | string | null}): number {
  const address = server.address();
  assert.ok(address && typeof address === 'object', 'expected a listening TCP server');
  return address.port;
}

/** Like the Appium logger: `errorWithException` logs and returns the error for the caller to throw. */
export const noopLog: AppiumLogger = {
  info() {},
  debug() {},
  warn() {},
  error() {},
  errorWithException: (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
} as unknown as AppiumLogger;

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

/** A VM transport around a socket, or a partial double of it. */
export function vmTransport(socket: unknown = null, kind: 'mobile' | 'desktop' = 'mobile') {
  const transport =
    kind === 'mobile' ? new MobileVmTransport(noopLog as never) : new DesktopVmTransport(noopLog as never);
  transport.socket = socket as never;
  return transport;
}

/** A transport around a browser double. */
export const browserTransport = (browser: unknown) => new ChromiumTransport(browser as never);

/** The Dart VM connection of a driver whose session uses a VM transport. */
export const socketOf = (driver: {_transport: unknown}) => (driver._transport as VmTransport).socket;

/** Passes a partial driver double where the commands expect the whole driver host. */
export const asHost = (partial: object) => partial as unknown as FlutterDriverHost;

/** Routes `adb forward --no-rebind` of an ADB double to its `forwardPort`. */
export function withForward<T extends {forwardPort: (local: string, remote: string) => unknown}>(adb: T) {
  return Object.assign(adb, {
    adbExec: async (args: string[]) => {
      const [local, remote] = args.slice(-2).map((spec) => spec.replace('tcp:', ''));
      await adb.forwardPort(local, remote);
      return '';
    },
  });
}
