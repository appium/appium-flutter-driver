import {setTimeout as delay} from 'node:timers/promises';

import type {AppiumLogger} from '@appium/types';
import {errors} from 'appium/driver.js';

import type {DriverReply, FlutterTransport, ScrollUntilRequest, VmService} from '../transport.js';
import type {IsolateSocket} from './isolate_socket.js';

// ScreenshotFormat.png of flutter_driver
const PNG_FORMAT = '4';
const MAX_DESKTOP_FINDER_WAIT_MS = 250;

/** Flutter driver commands through the Dart VM Service of the app. */
export abstract class VmTransport implements FlutterTransport, VmService {
  /** The connection to the Dart VM Service; null until the session connects. */
  public socket: IsolateSocket | null = null;

  constructor(protected readonly log: AppiumLogger) {}

  public get vm(): VmService {
    return this;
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

  /** Starts using a new connection, and drops the previous one. */
  public attach(socket: IsolateSocket): void {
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

  /** Drops the connection without waiting. */
  public dispose(): void {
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

/** The VM transport of a mobile app, where the scrolling gestures go through the native driver. */
export class MobileVmTransport extends VmTransport {
  /** Collects the garbage of every isolate. */
  public async forceGC(): Promise<void> {
    const response = (await this.call('_collectAllGarbage', {isolateId: this.isolateId})) as {type: string};
    if (response.type !== 'Success') {
      throw new Error(`Could not forceGC, response was ${JSON.stringify(response)}`);
    }
  }

  /** Scrolls while the finder is pending, so that a failure during a gesture is retained. */
  public async scrollUntil(request: ScrollUntilRequest): Promise<unknown> {
    const {gesture, remainingMs, waitForReply} = request;
    // Observe the finder immediately so a failure during a gesture is retained.
    const finderTimeout = remainingMs();
    const target = request.wait(finderTimeout, finderTimeout);
    let pending = true;
    const finishWait = () => {
      pending = false;
    };
    void target.then(finishWait, finishWait);
    while (pending) {
      const ms = remainingMs();
      if (ms !== undefined && gesture.durationMilliseconds >= ms) {
        await waitForReply(target, ms);
        break;
      }
      try {
        await waitForReply(request.drag(ms), ms);
      } catch (error) {
        if (error instanceof errors.TimeoutError || error instanceof errors.InvalidArgumentError) {
          throw error;
        }
        // A transient gesture error can be retried while the finder is pending.
        await delay(Math.min(10, remainingMs() ?? 10));
      }
    }
    await target;
    const ms = remainingMs();
    return waitForReply(request.intoView(ms, ms), ms);
  }
}

/** The VM transport of a desktop app, where the app is scrolled through the Flutter driver only. */
export class DesktopVmTransport extends VmTransport {
  /** Collects the garbage of the main isolate, and checks the allocation profile that the VM returns. */
  public async forceGC(): Promise<void> {
    const result = await this.call('getAllocationProfile', {isolateId: this.isolateId, gc: true});
    if (result?.type !== 'AllocationProfile') {
      throw new Error('The Dart VM did not return an allocation profile after garbage collection');
    }
  }

  /** Probes the finder before each drag, because a newly built item can still be outside the hit-test area. */
  public async scrollUntil(request: ScrollUntilRequest): Promise<unknown> {
    const {gesture, remainingMs, waitForReply} = request;
    const gestureFits = (ms?: number) => ms === undefined || gesture.durationMilliseconds < ms;
    for (;;) {
      const ms = remainingMs();
      if (!gestureFits(ms)) {
        await waitForReply(request.wait(ms, ms), ms);
        break;
      }

      // Reserve enough of the command timeout for the next drag.
      const finderBudget = (ms ?? Infinity) - gesture.durationMilliseconds;
      const probeMs = Math.min(MAX_DESKTOP_FINDER_WAIT_MS, Math.max(1, finderBudget));
      try {
        await waitForReply(request.wait(probeMs, ms), ms);
        break;
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) {
          throw error;
        }
      }

      const dragMs = remainingMs();
      if (gestureFits(dragMs)) {
        await waitForReply(request.drag(dragMs), dragMs);
      }
    }
    const ms = remainingMs();
    return waitForReply(request.intoView(ms, ms), ms);
  }
}
