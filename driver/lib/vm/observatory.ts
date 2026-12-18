import type {EventEmitter} from 'node:events';
import {URL} from 'node:url';

import type {AppiumLogger} from '@appium/types';
import {retryInterval} from 'asyncbox';

import {errorMessage} from '../util/index.js';
import {
  DartVmConnectionClosedError,
  type IsolateDiscovery,
  IsolateSocket,
  normalizeIsolateId,
} from './isolate_socket.js';
import {LogMonitor, type LogEntry} from './log-monitor.js';

/** What the connection to the Dart VM Service needs from its owner. */
type LogHost = {log: AppiumLogger};

// Dart 3 VM service announcement in Android logcat and iOS syslog.
const VM_SERVICE_URL_PATTERN = /The Dart VM service is listening on (http:\/\/[\w:/=.[\]-]+)/;

const moduleCheckIntervalCount = 30;
const moduleCheckIntervalMs = 500;
// Allow time for metadata replies in addition to the polling intervals.
const recoveryTimeoutMs = moduleCheckIntervalCount * moduleCheckIntervalMs + 5000;

async function selectFlutterDriverIsolate(
  this: LogHost,
  socket: IsolateDiscovery,
  previousMisses: Set<string | number>,
  firstProbe: boolean,
  configuredIsolateId?: string | number,
  preferredIsolateId?: string | number,
): Promise<string | number> {
  // Skip a miss for one poll only. An existing isolate may register the extension later.
  const skip = new Set(previousMisses);
  previousMisses.clear();
  const hasFlutterDriverExtension = async (id: string | number) => {
    if (skip.has(id)) {
      return false;
    }
    const isolate = await socket.getIsolate(id);
    if (Array.isArray(isolate?.extensionRPCs) && isolate.extensionRPCs.includes('ext.flutter.driver')) {
      return true;
    }
    previousMisses.add(id);
    return false;
  };
  // On the first attach an explicitly configured isolate is required. Reconnect may discover a replacement.
  if (configuredIsolateId && !preferredIsolateId) {
    const id = normalizeIsolateId(configuredIsolateId);
    if (!(await hasFlutterDriverExtension(id))) {
      throw new Error(`"ext.flutter.driver" is not found in the given isolate ${configuredIsolateId}`);
    }
    return id;
  }

  const vm = await socket.getVM();
  if (!Array.isArray(vm?.isolates)) {
    throw new Error(`Cannot get Dart VM isolate info`);
  }
  const preferred =
    preferredIsolateId && vm.isolates.find(({id}) => normalizeIsolateId(id) === normalizeIsolateId(preferredIsolateId));
  if (preferred && (await hasFlutterDriverExtension(preferred.id))) {
    return preferred.id;
  }
  if (firstProbe && preferredIsolateId) {
    this.log.info(
      `Previous Flutter driver isolate ${preferredIsolateId} is unavailable. Discovering an active isolate.`,
    );
  }
  for (const candidate of vm.isolates) {
    if (candidate === preferred) {
      continue;
    }
    if (!(await hasFlutterDriverExtension(candidate.id))) {
      continue;
    }
    // e.g. 'isolates/2978358234363215' or '2978358234363215'
    this.log.info(
      `Selected Flutter driver isolate: ${candidate.id} (${candidate.name}, group ${candidate.isolateGroupId ?? `unknown`})`,
    );
    return candidate.id;
  }

  throw new Error(`"ext.flutter.driver" is not found in any Dart isolate`);
}

interface ConnectionOptions {
  setupTimeoutMs?: number;
  preferredIsolateId?: string | number;
}

function instrumentSocketCall(driver: LogHost, socket: IsolateSocket) {
  const originalCall = socket.call.bind(socket);
  socket.call = async (...args: Parameters<IsolateSocket['call']>) => {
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
  socket: IsolateDiscovery,
  isolateId: string | number | undefined,
  options: ConnectionOptions,
) {
  // A background engine may start before the UI isolate. Retry discovery while the socket is open.
  const misses = new Set<string | number>();
  let probe = 0;
  const result = await retryInterval(moduleCheckIntervalCount, moduleCheckIntervalMs, async () => {
    const first = probe++ === 0;
    if (!options.preferredIsolateId || probe === moduleCheckIntervalCount) {
      misses.clear();
    }
    try {
      return await selectFlutterDriverIsolate.call(
        driver,
        socket,
        misses,
        first,
        isolateId,
        options.preferredIsolateId,
      );
    } catch (error) {
      if (error instanceof DartVmConnectionClosedError) {
        return error;
      }
      throw error;
    }
  });
  if (result instanceof DartVmConnectionClosedError) {
    throw result;
  }
  if (result === null) {
    throw new Error('No Flutter driver isolate was selected');
  }
  return result;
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
      this.socket.isolateId = await waitForDriverIsolate(this.driver, this.socket, this.isolateId, this.options);
      this.resolve(this.socket);
    } catch (error) {
      this.fail(`Cannot set up the connection to ${this.host}: ${errorMessage(error)}`);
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
  connected.onReconnect = async (discovery) => {
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Discovery timed out after ${recoveryTimeoutMs} ms`)),
          recoveryTimeoutMs,
        );
      });
      return await Promise.race([
        waitForDriverIsolate(this, discovery, undefined, {preferredIsolateId: connected.isolateId}),
        deadline,
      ]);
    } catch (error) {
      this.log.warn(`Isolate discovery after reconnect to ${host} failed: ${errorMessage(error)}`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
  return connected;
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
