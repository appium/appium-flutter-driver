import type {ExternalDriver} from '@appium/types';

import {toW3cError} from '../error-mapping.js';
import type {Finder} from '../finders.js';
import type {FlutterSession} from '../session.js';
import type {DriverReply, DriverRequest} from '../vm/driver-ext.js';
import type {CommandHost} from './host.js';

/** Flutter driver commands wait up to 5 s unless told otherwise. */
const DEFAULT_DRIVER_TIMEOUT_MS = 5000;
/** Added to the command's own timeout, so the driver extension reports its timeout before the request expires. */
const REPLY_SLACK_MS = 10_000;

/** The arguments of a Flutter driver command. */
export interface DriverCall {
  /** Finder the command applies to. */
  finder?: Finder;
  /** Further arguments of the command. */
  args?: Record<string, unknown>;
  /** The command's own wait limit in ms; sent to the driver and bounds the reply. */
  timeout?: number;
  /** ms the command takes by itself (a gesture's duration); the reply may take that long. */
  duration?: number;
}

/** What a command gets to talk to the app. */
export interface CommandContext {
  session: FlutterSession;
  /** Runs a Flutter driver command and returns its response; a failure of the command is thrown. */
  command(name: string, call?: DriverCall): Promise<any>;
  /** Runs a Flutter driver command and returns the extension's whole reply, `isError` included. */
  raw(name: string, call?: DriverCall): Promise<DriverReply>;
}

/**
 * Runs `run` with the connected session (a context error outside `FLUTTER`); failures become W3C errors.
 * @param host The plugin the command belongs to.
 * @param driver The host driver, as given to the command.
 * @param run The work to do with the connected session.
 */
export async function withFlutter<T>(
  host: CommandHost,
  driver: ExternalDriver,
  run: (ctx: CommandContext) => Promise<T>,
): Promise<T> {
  try {
    const session = await host._activeSession(driver);
    const appId = host._appId(driver);
    return await run({
      session,
      command: (name, call) => session.send(requestOf(name, call), appId, replyTimeout(call)),
      raw: (name, call) => session.sendRaw(requestOf(name, call), appId, replyTimeout(call)),
    });
  } catch (err) {
    throw toW3cError(err);
  }
}

function requestOf(command: string, {finder, args, timeout}: DriverCall = {}): DriverRequest {
  return {...finder, ...args, ...(timeout === undefined ? {} : {timeout}), command};
}

function replyTimeout({timeout, duration}: DriverCall = {}): number {
  return Math.max(timeout ?? DEFAULT_DRIVER_TIMEOUT_MS, duration ?? 0) + REPLY_SLACK_MS;
}
