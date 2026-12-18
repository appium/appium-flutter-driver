import type {AppiumLogger} from '@appium/types';

import type {DriverReply, FlutterTransport, ScrollUntilRequest, VmService} from '../transport.js';
import type {IsolateSocket} from './isolate_socket.js';

// ScreenshotFormat.png of flutter_driver
const PNG_FORMAT = '4';

/** Flutter driver commands through the Dart VM Service of the app. */
export abstract class VmTransport implements FlutterTransport, VmService {
  /** The connection to the Dart VM Service; null until the session connects. */
  public socket: IsolateSocket | null = null;

  constructor(protected readonly log: AppiumLogger) {}

  public get vm(): VmService {
    return this;
  }

  /** Whether the attached VM socket is ready, excluding reconnects and closed connections. */
  public get isConnected(): boolean {
    return this.socket?.isConnected ?? false;
  }

  public get isolateId(): string | number {
    return this.connection().isolateId;
  }

  public set isolateId(id: string | number) {
    this.connection().isolateId = id;
  }

  public async call(...args: [method: string, params?: object, replyTimeout?: number]): Promise<any> {
    return await this.connection().call(...args);
  }

  public async getVM(): Promise<any> {
    return await this.connection().getVM();
  }

  public async getIsolate(isolateId: string | number): Promise<any> {
    return await this.connection().getIsolate(isolateId);
  }

  public async send(
    command: {command: string; [key: string]: unknown},
    replyTimeout?: number | null,
  ): Promise<DriverReply> {
    return await this.connection().executeSocketCommand(command, replyTimeout ?? undefined);
  }

  /** Takes the screenshot with the Flutter driver command, or the engine's one in the older Flutter versions. */
  public async screenshot(): Promise<string> {
    const socket = this.connection();
    try {
      // The driver extension renders the layer tree in the framework. The engine's `_flutter.screenshot`
      // below cannot do it with Impeller, the default renderer (https://github.com/flutter/flutter/issues/170357).
      const {isError, response} = await socket.executeSocketCommand({command: 'screenshot', format: PNG_FORMAT});
      if (!isError && response?.data) {
        return response.data;
      }
      this.log.debug(`The Flutter driver screenshot command failed: ${JSON.stringify(response)}`);
    } catch (e) {
      this.log.debug(`The Flutter driver screenshot command failed: ${(e as Error).message}`);
    }
    // Flutter 3.10–3.27 lack the driver extension screenshot command.
    const response = (await socket.call(`_flutter.screenshot`)) as any;
    return response.screenshot;
  }

  public abstract forceGC(): Promise<void>;

  public abstract scrollUntil(request: ScrollUntilRequest): Promise<unknown>;

  private disposed = false;

  /**
   * Starts using a new connection, and drops the previous one.
   * @throws {Error} The transport was disposed while the connection was being set up; the new connection is closed.
   */
  public attach(socket: IsolateSocket): void {
    if (this.disposed) {
      socket.dispose();
      throw new Error('The session was stopped while connecting to the Dart VM Service');
    }
    const previous = this.socket;
    this.socket = socket;
    previous?.dispose();
  }

  /** Closes the connection and forgets it. */
  public detach(): IsolateSocket | null {
    const previous = this.socket;
    try {
      previous?.close();
    } catch {}
    this.socket = null;
    return previous;
  }

  /** Drops the connection without waiting. Final: a connection that finishes later is closed by `attach`. */
  public dispose(): void {
    this.disposed = true;
    this.socket?.dispose();
    this.socket = null;
  }

  protected connection(): IsolateSocket {
    if (!this.socket) {
      throw new Error('There is no connection to the Dart VM Service');
    }
    return this.socket;
  }
}
