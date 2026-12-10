import {URL} from 'node:url';

import {errors} from 'appium/driver.js';
import {retryInterval} from 'asyncbox';
import _ from 'lodash';

import type {FlutterDriver} from '../driver.js';
import {decode} from './base64url.js';
import {DartVmConnectionClosedError, IsolateSocket} from './isolate_socket.js';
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
  isolateId?: string | number,
  preferredIsolateId?: string | number,
): Promise<void> {
  if (preferredIsolateId) {
    const vm = await socket.getVM();
    if (
      vm?.isolates?.some(({id}) => id === preferredIsolateId) &&
      (await socket.hasFlutterDriverExtension(preferredIsolateId))
    ) {
      socket.isolateId = preferredIsolateId;
      return;
    }
  }
  if (isolateId) {
    if (!(await socket.hasFlutterDriverExtension(isolateId))) {
      throw new Error(`"ext.flutter.driver" is not found in the given isolate ${isolateId}`);
    }
    return;
  }

  const vm = await socket.getVM();
  if (!Array.isArray(vm?.isolates)) {
    throw new Error(`Cannot get Dart VM isolate info`);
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

// SOCKETS
/**
 * Opens an isolate socket for the given Flutter observatory URL.
 */
export async function connectSocket(
  this: FlutterDriver,
  dartObservatoryURL: string,
  caps: Record<string, any>,
  options: {setupTimeoutMs?: number; preferredIsolateId?: string | number} = {},
): Promise<IsolateSocket> {
  const isolateId = caps.isolateId;

  this.log.debug(`Establishing a connection to the Dart Observatory`);

  const connectedPromise = new Promise<IsolateSocket | null>((resolve) => {
    const socket = new IsolateSocket(dartObservatoryURL);

    let settled = false;
    const deadline = options.setupTimeoutMs
      ? setTimeout(() => {
          this.log.error('Timed out establishing the Dart VM Service connection');
          removeListenerAndResolve(null);
        }, options.setupTimeoutMs)
      : undefined;

    const removeListenerAndResolve = (r: IsolateSocket | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      socket.removeListener(`error`, onErrorListener);
      socket.removeListener(`timeout`, onTimeoutListener);
      socket.removeListener(`open`, onOpenListener);
      if (!r) {
        socket.dispose();
      }
      resolve(r);
    };

    // Add an 'error' event handler for the client socket
    const onErrorListener = (ex: Error) => {
      this.log.error(`Connection to ${dartObservatoryURL} got an error: ${ex.message}`);
      removeListenerAndResolve(null);
    };
    socket.on(`error`, onErrorListener);
    // Add a 'close' event handler for the client socket
    socket.on(`close`, () => {
      this.log.info(`Connection to ${dartObservatoryURL} closed`);
      // @todo do we need to set this.socket = null?
    });
    // Add a 'timeout' event handler for the client socket
    const onTimeoutListener = () => {
      this.log.error(`Connection to ${dartObservatoryURL} timed out`);
      removeListenerAndResolve(null);
    };
    socket.on(`timeout`, onTimeoutListener);
    const setUpSocket = async () => {
      const originalSocketCall = socket.call;
      socket.call = async (...args: any) => {
        try {
          // `await` is needed so that rejected promise will be thrown and caught
          return await originalSocketCall.apply(socket, args);
        } catch (e) {
          // A dropped connection must fail the caller. Handlers such as enterText return this
          // result as is, so an undefined result here would report the command as a success.
          if (e instanceof DartVmConnectionClosedError) {
            throw e;
          }
          if (!socket.isConnected) {
            throw new DartVmConnectionClosedError(`The Dart VM connection is closed (${e?.message ?? e})`);
          }
          this.log.errorWithException(e instanceof Error ? e : new Error(JSON.stringify(e)));
        }
      };
      this.log.info(`Connecting to Dart Observatory: ${dartObservatoryURL}`);

      if (isolateId) {
        this.log.info(`Listing the given isolate id: ${isolateId}`);
        socket.isolateId = isolateId;
      }

      // It could take time to load the expected module. Refresh automatic discovery on each
      // retry because a background engine can start before the UI isolate that exposes the driver.
      // A closed connection cannot recover by retrying, so stop the retries and fail the setup.
      let connectionClosedError: DartVmConnectionClosedError | undefined;
      try {
        await retryInterval(moduleCheckIntervalCount, moduleCheckIntervalMs, async () => {
          try {
            await selectFlutterDriverIsolate.call(this, socket, isolateId, options.preferredIsolateId);
          } catch (e) {
            if (e instanceof DartVmConnectionClosedError) {
              connectionClosedError = e;
              return;
            }
            throw e;
          }
        });
      } catch (e) {
        this.log.error(e.message);
        removeListenerAndResolve(null);
        return;
      }
      if (connectionClosedError) {
        throw connectionClosedError;
      }
      removeListenerAndResolve(socket);
    };
    // `open` listeners are not awaited. Settle the connection promise on a setup failure instead of
    // leaving an unhandled rejection and a promise that never settles.
    const onOpenListener = () => {
      setUpSocket().catch((e) => {
        this.log.error(`Cannot set up the connection to ${dartObservatoryURL}: ${e.message}`);
        removeListenerAndResolve(null);
      });
    };
    socket.on(`open`, onOpenListener);
  });

  const connectedSocket = await connectedPromise;
  if (connectedSocket) {
    return connectedSocket;
  }

  throw new Error(
    `Cannot connect to the Dart Observatory URL ${dartObservatoryURL}. Check the server log for more details`,
  );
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
      throw new errors.TimeoutError(data.response);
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
