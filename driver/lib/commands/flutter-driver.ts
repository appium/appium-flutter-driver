import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';

import type {FlutterDriverHost} from '../driver-host.js';
import type {FlutterTransport, VmService} from '../transport.js';
import {decode} from '../util/base64url.js';
import {FlutterCommandTimeoutError} from '../util/errors.js';

const truncateLength = 500;

/** The transport of the session; throws when the session has none. */
export function getTransport(driver: Pick<FlutterDriverHost, '_transport'>): FlutterTransport {
  if (!driver._transport) {
    throw new Error('The session has no connection to the app');
  }
  return driver._transport;
}

/** The Dart VM Service of the session; throws when the app has none, like a browser. */
export function getVmService(driver: Pick<FlutterDriverHost, '_transport'>): VmService {
  const vm = getTransport(driver).vm;
  if (!vm) {
    throw new errors.UnsupportedOperationError('The app has no Dart VM Service connection');
  }
  return vm;
}

/**
 * Fetches isolate metadata from the connected Flutter VM service.
 */
export async function executeGetIsolateCommand(this: FlutterDriverHost, isolateId: string | number) {
  this.log.debug(`>>> getIsolate`);
  const isolate = await getVmService(this).getIsolate(isolateId);
  this.log.debug(`<<< ${util.truncateString(JSON.stringify(isolate), {length: truncateLength, omission: '...'})}`);
  return isolate;
}

/**
 * Fetches VM metadata from the connected Flutter VM service.
 */
export async function executeGetVMCommand(this: FlutterDriverHost) {
  this.log.debug(`>>> getVM`);
  const vm = await getVmService(this).getVM();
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
  return getTransport(driver).send(args, replyTimeout);
}

/**
 * Sends a Flutter driver command, optionally targeted at a finder, through the session transport.
 * @param command The Flutter driver command name.
 * @param elementBase64 The base64 finder (or a W3C element reference) that the command targets.
 * @param extraArgs Extra arguments of the command.
 * @param replyTimeout How long to wait for the reply; null waits as long as the command's own timeout.
 * @returns The `response` of the Flutter driver extension.
 * @throws {FlutterCommandTimeoutError} The command timed out waiting for its condition.
 * @throws {errors.InvalidArgumentError} The element is neither a base64 finder nor an element reference.
 * @throws {Error} The session has no transport, the app sent no reply, or the extension reported an error.
 */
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
