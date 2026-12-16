import type {EventEmitter} from 'node:events';
import {URL} from 'node:url';

import {util} from 'appium/support.js';
import {retryInterval} from 'asyncbox';

import type {FlutterDriverHost} from '../driver-host.js';

/** What the connection to the Dart VM Service needs from its owner. */
type LogHost = Pick<FlutterDriverHost, 'log'>;
import {decode} from './base64url.js';
import {FlutterCommandTimeoutError} from './errors.js';
import {DartVmConnectionClosedError, IsolateSocket, normalizeIsolateId} from './isolate_socket.js';
import {LogMonitor, type LogEntry} from './log-monitor.js';

const truncateLength = 500;
// Dart 3 VM service announcement in Android logcat and iOS syslog.
const VM_SERVICE_URL_PATTERN = /The Dart VM service is listening on (http:\/\/[\w:/=.[\]-]+)/;

const moduleCheckIntervalCount = 30;
const moduleCheckIntervalMs = 500;

async function selectFlutterDriverIsolate(
  this: LogHost,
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

function instrumentSocketCall(driver: LogHost, socket: IsolateSocket) {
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
      throw driver.log.errorWithException(e instanceof Error ? e : new Error(JSON.stringify(e)));
    }
  };
}

async function waitForDriverIsolate(
  driver: LogHost,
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
    private readonly driver: LogHost,
    private readonly socket: IsolateSocket,
    private readonly host: string,
    private readonly isolateId: string | number | undefined,
    private readonly options: ConnectionOptions,
    private readonly finish: (socket: IsolateSocket | null) => void,
  ) {}

  start() {
    this.socket.on('open', this.onOpen);
    this.socket.on('error', this.onError);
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
      this.driver.log.info(`Connecting to the Dart VM Service at ${this.host}`);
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
  this: LogHost,
  vmServiceUrl: string,
  caps: Record<string, any>,
  options: ConnectionOptions = {},
): Promise<IsolateSocket> {
  const host = URL.canParse(vmServiceUrl) ? new URL(vmServiceUrl).host : '(invalid endpoint)';
  const failure = `Cannot connect to the Dart VM Service URL at ${host}. Check the server log for more details`;
  let socket: IsolateSocket;
  try {
    socket = new IsolateSocket(vmServiceUrl);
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
export async function executeGetIsolateCommand(this: FlutterDriverHost, isolateId: string | number) {
  this.log.debug(`>>> getIsolate`);
  const isolate = await (this._socket as IsolateSocket).getIsolate(isolateId);
  this.log.debug(`<<< ${util.truncateString(JSON.stringify(isolate), {length: truncateLength, omission: '...'})}`);
  return isolate;
}

/**
 * Fetches VM metadata from the connected Flutter VM service.
 */
export async function executeGetVMCommand(this: FlutterDriverHost) {
  this.log.debug(`>>> getVM`);
  const vm = await (this._socket as IsolateSocket).getVM();
  this.log.debug(`<<< ${util.truncateString(JSON.stringify(vm), {length: truncateLength, omission: '...'})}`);
  return vm;
}

/**
 * Send a command through the active Flutter transport, preserving the extension response envelope.
 */
export function sendFlutterCommand(
  driver: FlutterDriverHost,
  args: {command: string; [key: string]: unknown},
  replyTimeout?: number | null,
) {
  return driver._desktopChromium
    ? driver._desktopChromium.execute(args, undefined, replyTimeout)
    : driver._socket!.executeSocketCommand(args, replyTimeout ?? undefined);
}

export async function executeElementCommand(
  this: FlutterDriverHost,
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

export function startVmServiceLogMonitor(logs: EventEmitter): LogMonitor {
  return new LogMonitor(logs, (entry) => extractObservatoryUrl(entry) !== null).start();
}

export async function waitForVmServiceUrl(
  monitor: LogMonitor,
  maxRetryCount?: number,
  retryBackoffTime?: number,
): Promise<URL> {
  const entry = await monitor.waitForLastMatchExist(maxRetryCount, retryBackoffTime);
  const url = entry && extractObservatoryUrl(entry);
  if (!url) {
    throw new Error('No valid Dart VM Service URL was found in the device log.');
  }
  return url;
}

/** Convert the Dart VM Service HTTP endpoint to its WebSocket URL, preserving the auth token. */
export function extractObservatoryUrl(logEntry: LogEntry): URL | null {
  const match = logEntry.message.match(VM_SERVICE_URL_PATTERN);
  if (!match) {
    return null;
  }

  try {
    const url = new URL(match[1]);
    url.protocol = 'ws:';
    url.pathname += 'ws';
    return url;
  } catch {
    return null;
  }
}
