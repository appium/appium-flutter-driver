import {errors} from 'appium/driver.js';
import {Client} from 'rpc-websockets';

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

export class IsolateSocket extends Client {
  // ensure the instance has the expected runtime members
  public isolateId: number | string = 0;
  private transportErrorCode?: string;
  private closeCode?: number;

  // declare members that come from the base `Client`/`CommonClient` so
  // TypeScript recognizes their presence when using `IsolateSocket`.
  declare public on: (...args: any[]) => any;
  declare public removeListener: (...args: any[]) => any;
  declare public call: (...args: any[]) => Promise<any>;
  declare public close: (...args: any[]) => void;

  constructor(address?: string) {
    // Forward to the underlying rpc-websockets Client constructor
    // (address and optional options are supported by the upstream Client).
    // Use `any` to avoid widening the signature here.

    // @ts-ignore - runtime call is valid; types are provided by the package
    super(address as any);
    this.on('open', () => {
      this.transportErrorCode = undefined;
      this.closeCode = undefined;
    });
    this.on('error', this.recordTransportError);
    this.on('close', (code: number) => {
      this.closeCode = code;
      this.rejectPendingCalls();
    });
  }

  private recordTransportError = (event: {error?: NodeJS.ErrnoException; code?: string}) => {
    const code = event.error?.code ?? event.code;
    // A failed reconnect must not overwrite the cause of the original disconnect.
    if (this.isConnected && typeof code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(code)) {
      this.transportErrorCode = code;
    }
  };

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

  public async hasFlutterDriverExtension(isolateId: string | number): Promise<boolean> {
    const isolate = await this.getIsolate(isolateId);
    return Array.isArray(isolate?.extensionRPCs) && isolate.extensionRPCs.includes(`ext.flutter.driver`);
  }

  public async executeSocketCommand(args: ExecuteArgs, replyTimeout?: number) {
    try {
      return (await this.call('ext.flutter.driver', {...args, isolateId: this.isolateId}, replyTimeout)) as {
        isError: boolean;
        response: any;
      };
    } catch (err) {
      if (replyTimeout !== undefined && err instanceof Error && err.message === 'reply timeout') {
        throw new errors.TimeoutError(`No Dart VM reply to ${args.command} within ${replyTimeout} ms`);
      }
      throw err;
    }
  }

  /**
   * Whether the Dart VM connection is open. rpc-websockets keeps this state in a private field.
   */
  public get isConnected(): boolean {
    return Boolean((this as any).ready);
  }

  /**
   * Closes this client for good, without the automatic reconnect of rpc-websockets.
   * When the connection drops, rpc-websockets clears its socket and schedules a reconnect before
   * the `close` event fires. `close()` only closes an existing socket, so it cannot stop that
   * reconnect, and disabling reconnection alone does not stop it either because the scheduled
   * callback calls `_connect()` anyway. Clear the scheduled reconnect too.
   */
  public dispose(): void {
    this.removeListener('error', this.recordTransportError);
    const client = this as any;
    client.reconnect = false;
    clearTimeout(client.reconnect_timer_id);
    client.reconnect_timer_id = undefined;
    this.close();
  }

  private rejectPendingCalls() {
    const queue: Record<string, {promise: [unknown, (err: Error) => void]; timeout?: NodeJS.Timeout}> =
      (this as any).queue ?? {};
    for (const [id, {promise, timeout}] of Object.entries(queue)) {
      clearTimeout(timeout);
      delete queue[id];
      promise[1](
        new DartVmConnectionClosedError(`The Dart VM connection was closed before it replied${this.disconnectDetails}`),
      );
    }
  }
}
