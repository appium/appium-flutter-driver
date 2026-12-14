import {URL} from 'node:url';

import {errors} from 'appium/driver.js';
import {retryInterval} from 'asyncbox';
import _ from 'lodash';

import type {FlutterDriver} from '../driver.js';
import {decode} from './base64url.js';
import {DartVmConnectionClosedError, IsolateSocket, normalizeIsolateId} from './isolate_socket.js';
import type {LogEntry} from './log-monitor.js';

const truncateLength = 500;
// https://github.com/flutter/flutter/blob/f90b019c68edf4541a4c8273865a2b40c2c01eb3/dev/devicelab/lib/framework/runner.dart#L183
//  e.g. 'Observatory listening on http://127.0.0.1:52817/_w_SwaKs9-g=/'
// https://github.com/flutter/flutter/blob/52ae102f182afaa0524d0d01d21b2d86d15a11dc/packages/flutter_tools/lib/src/resident_runner.dart#L1386-L1389
//  e.g. 'An Observatory debugger and profiler on ${device.device.name} is available at: http://127.0.0.1:52817/_w_SwaKs9-g=/'
export const OBSERVATORY_URL_PATTERN = new RegExp(
  `(Observatory listening on |` +
    `An Observatory debugger and profiler on\\s.+\\sis available at: |` +
    `The Dart VM service is listening on )` +
    `((http|//)[a-zA-Z0-9:/=_\\-.\\[\\]]+)`,
);

const moduleCheckIntervalCount = 30;
const moduleCheckIntervalMs = 500;

async function selectFlutterDriverIsolate(
  this: FlutterDriver,
  socket: IsolateSocket,
  configuredIsolateId?: string | number,
  preferredIsolateId?: string | number,
): Promise<void> {
  // On the first attach an explicitly configured isolate is required. Reconnect may discover a replacement.
  if (configuredIsolateId && !preferredIsolateId) {
    const id = normalizeIsolateId(configuredIsolateId);
    if (!(await socket.hasFlutterDriverExtension(id))) {
      throw new Error(`"ext.flutter.driver" is not found in the given isolate ${configuredIsolateId}`);
    }
    socket.isolateId = id;
    return;
  }

  const vm = await socket.getVM();
  if (!Array.isArray(vm?.isolates)) {
    throw new Error(`Cannot get Dart VM isolate info`);
  }
  if (preferredIsolateId) {
    const preferredId = normalizeIsolateId(preferredIsolateId);
    const preferred = vm.isolates.find(({id}) => normalizeIsolateId(id) === preferredId);
    if (preferred && (await socket.hasFlutterDriverExtension(preferred.id))) {
      socket.isolateId = preferred.id;
      return;
    }
    this.log.info(
      `Previous Flutter driver isolate ${preferredIsolateId} is unavailable. Discovering an active isolate.`,
    );
  }
  this.log.info(`Listing all isolates: ${JSON.stringify(vm.isolates)}`);

  for (const candidate of vm.isolates) {
    if (!(await socket.hasFlutterDriverExtension(candidate.id))) {
      continue;
    }
    // e.g. 'isolates/2978358234363215' or '2978358234363215'
    socket.isolateId = candidate.id;
    this.log.info(
      `Selected Flutter driver isolate: ${candidate.id} (${candidate.name}, group ${candidate.isolateGroupId ?? `unknown`})`,
    );
    return;
  }

  throw new Error(`"ext.flutter.driver" is not found in any Dart isolate`);
}

interface ConnectionOptions {
  setupTimeoutMs?: number;
  preferredIsolateId?: string | number;
}

function instrumentSocketCall(driver: FlutterDriver, socket: IsolateSocket) {
  const originalCall = socket.call.bind(socket);
  socket.call = async (...args: any[]) => {
    try {
      return await originalCall(...args);
    } catch (e) {
      if (e instanceof DartVmConnectionClosedError) {
        throw e;
      }
      if (!socket.isConnected) {
        throw new DartVmConnectionClosedError(`The Dart VM connection is closed${socket.disconnectDetails}`);
      }
      driver.log.errorWithException(e instanceof Error ? e : new Error(JSON.stringify(e)));
    }
  };
}

async function waitForDriverIsolate(
  driver: FlutterDriver,
  socket: IsolateSocket,
  isolateId: string | number | undefined,
  options: ConnectionOptions,
) {
  // A background engine may start before the UI isolate. Retry discovery while the socket is open.
  let closed: DartVmConnectionClosedError | undefined;
  await retryInterval(moduleCheckIntervalCount, moduleCheckIntervalMs, async () => {
    try {
      await selectFlutterDriverIsolate.call(driver, socket, isolateId, options.preferredIsolateId);
    } catch (error) {
      if (!(error instanceof DartVmConnectionClosedError)) {
        throw error;
      }
      closed = error;
    }
  });
  if (closed) {
    throw closed;
  }
}

class ConnectionAttempt {
  private deadline?: NodeJS.Timeout;
  private settled = false;

  constructor(
    private readonly driver: FlutterDriver,
    private readonly socket: IsolateSocket,
    private readonly host: string,
    private readonly isolateId: string | number | undefined,
    private readonly options: ConnectionOptions,
    private readonly finish: (socket: IsolateSocket | null) => void,
  ) {}

  start() {
    this.socket.on('open', this.onOpen);
    this.socket.on('error', this.onError);
    this.socket.on('timeout', this.onTimeout);
    const {driver, host, socket} = this;
    socket.on('close', () => driver.log.info(`Connection to ${host} closed${socket.disconnectDetails}`));
    if (this.options.setupTimeoutMs) {
      this.deadline = setTimeout(this.onTimeout, this.options.setupTimeoutMs);
    }
  }

  private onError = (event: {message?: string; error?: NodeJS.ErrnoException; code?: string}) => {
    // Keep transport diagnostics without copying arbitrary URL paths into the server log.
    const code = event.error?.code ?? event.code;
    const status = /^Unexpected server response: \d{3}\b/.exec(event.message ?? '')?.[0];
    const reason = status ?? (code && /^[A-Z][A-Z0-9_]+$/.test(code) ? code : undefined);
    this.fail(`Connection to ${this.host} failed${reason ? `: ${reason}` : ''}`);
  };
  private onTimeout = () => this.fail(`Connection to ${this.host} timed out`);
  private onOpen = async () => {
    try {
      this.driver.log.info(`Connecting to Dart Observatory at ${this.host}`);
      instrumentSocketCall(this.driver, this.socket);
      await waitForDriverIsolate(this.driver, this.socket, this.isolateId, this.options);
      this.resolve(this.socket);
    } catch (error) {
      this.fail(`Cannot set up the connection to ${this.host}: ${error.message}`);
    }
  };

  private fail(message: string) {
    if (!this.settled) {
      this.driver.log.error(message);
      this.resolve(null);
    }
  }

  private resolve(result: IsolateSocket | null) {
    if (this.settled) {
      return;
    }
    this.settled = true;
    clearTimeout(this.deadline);
    this.socket.removeListener('open', this.onOpen);
    this.socket.removeListener('error', this.onError);
    this.socket.removeListener('timeout', this.onTimeout);
    if (!result) {
      this.socket.dispose();
    }
    this.finish(result);
  }
}

/**
 * Connects to the Dart VM Service and selects an isolate with the Flutter driver extension.
 * @param options Controls the overall setup deadline and the isolate to prefer when reconnecting.
 */
export async function connectSocket(
  this: FlutterDriver,
  dartObservatoryURL: string,
  caps: Record<string, any>,
  options: ConnectionOptions = {},
): Promise<IsolateSocket> {
  const host = URL.canParse(dartObservatoryURL) ? new URL(dartObservatoryURL).host : '(invalid endpoint)';
  const failure = `Cannot connect to the Dart Observatory URL at ${host}. Check the server log for more details`;
  let socket: IsolateSocket;
  try {
    socket = new IsolateSocket(dartObservatoryURL);
  } catch {
    throw new Error(failure);
  }
  const connected = await new Promise<IsolateSocket | null>((resolve) =>
    new ConnectionAttempt(this, socket, host, caps.isolateId, options, resolve).start(),
  );
  if (!connected) {
    throw new Error(failure);
  }
  return connected;
}

/**
 * Fetches isolate metadata from the connected Flutter VM service.
 */
export async function executeGetIsolateCommand(this: FlutterDriver, isolateId: string | number) {
  this.log.debug(`>>> getIsolate`);
  const isolate = await (this.socket as IsolateSocket).getIsolate(isolateId);
  this.log.debug(`<<< ${_.truncate(JSON.stringify(isolate), {length: truncateLength})}`);
  return isolate;
}

/**
 * Fetches VM metadata from the connected Flutter VM service.
 */
export async function executeGetVMCommand(this: FlutterDriver) {
  this.log.debug(`>>> getVM`);
  const vm = await (this.socket as IsolateSocket).getVM();
  this.log.debug(`<<< ${_.truncate(JSON.stringify(vm), {length: truncateLength})}`);
  return vm;
}

/**
 * Send a command through the active Flutter transport, preserving the extension response envelope.
 */
export function sendFlutterCommand(
  driver: FlutterDriver,
  args: {command: string; [key: string]: unknown},
  replyTimeout?: number | null,
) {
  return driver.desktopChromium
    ? driver.desktopChromium.execute(args, undefined, replyTimeout)
    : driver.socket!.executeSocketCommand(args, replyTimeout ?? undefined);
}

/**
 * Error thrown when an invoked Flutter driver command times out waiting for its condition.
 * Distinguishes condition wait timeouts from transport or missing-extension timeouts.
 */
export class FlutterCommandTimeoutError extends errors.TimeoutError {}

export async function executeElementCommand(
  this: FlutterDriver,
  command: string,
  elementBase64?: string,
  extraArgs = {},
  replyTimeout?: number | null,
) {
  const elementObject = elementBase64 ? JSON.parse(decode(elementBase64)) : {};
  const serializedCommand = {...elementObject, ...extraArgs, command};
  this.log.debug(`>>> ${JSON.stringify(serializedCommand)}`);
  const data = await sendFlutterCommand(this, serializedCommand, replyTimeout);
  this.log.debug(`<<< ${JSON.stringify(data)} | previous command ${command}`);
  if (!data) {
    throw new Error(
      `Cannot execute command ${command}, no response from the Dart VM. Check the server log for the connection error`,
    );
  }
  if (data.isError) {
    // Flutter Driver returns TimeoutException as a message without an error code.
    // Match its command-specific prefix so exception details and stack traces can vary.
    if (typeof data.response === 'string' && data.response.startsWith(`Timeout while executing ${command}:`)) {
      throw new FlutterCommandTimeoutError(data.response);
    }
    throw new Error(`Cannot execute command ${command}, server response ${JSON.stringify(data, null, 2)}`);
  }
  return data.response;
}

/**
 * Extracts the Flutter observatory URL from a device log entry.
 */
export function extractObservatoryUrl(logEntry: LogEntry): URL | null {
  const match = logEntry.message.match(OBSERVATORY_URL_PATTERN);
  if (!match) {
    return null;
  }

  try {
    const result = new URL(match[2]);
    result.protocol = `ws`;
    result.pathname += `ws`;
    return result;
  } catch {
    return null;
  }
}
