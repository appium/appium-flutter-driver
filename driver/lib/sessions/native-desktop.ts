import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {connectSocket} from './observatory.js';

const setupTimeoutMs = 30000;

/** Validates the VM endpoint before opening a socket. */
export function nativeDesktopEndpoint(value: string, driver: FlutterDriverHost): string {
  const uri = URL.canParse(value) ? new URL(value) : null;
  if (!uri || !['ws:', 'wss:'].includes(uri.protocol)) {
    throw new errors.SessionNotCreatedError(
      'Native desktop sessions require appium:observatoryWsUri with a ws:// or wss:// Dart VM Service URL',
    );
  }
  if (uri.hostname === 'localhost') {
    // Pin the loopback address before opening the connection.
    uri.hostname = '127.0.0.1';
  } else if (!/^127(?:\.\d{1,3}){3}$/.test(uri.hostname) && uri.hostname !== '[::1]') {
    if (!driver.isFeatureEnabled('remote_vm_service')) {
      throw new errors.SessionNotCreatedError(
        'Remote Dart VM Service URLs require --allow-insecure=flutter:remote_vm_service',
      );
    }
  }
  return uri.href;
}

/** Attaches to a ws/wss loopback endpoint. Remote hosts require the remote_vm_service insecure feature. */
export async function startNativeDesktopSession(this: FlutterDriverHost, caps: Record<string, any>) {
  const endpoint = nativeDesktopEndpoint(caps.observatoryWsUri, this);
  try {
    this._socket = await connectSocket.call(this, endpoint, caps, {setupTimeoutMs});
  } catch (err) {
    throw new errors.SessionNotCreatedError(err.message);
  }
  this._nativeDesktop = true;
  this._connectedVmServiceUrl = endpoint;
}

/** Reopens the VM connection, preserving the selected isolate while its driver extension is available. */
export async function reconnectNativeDesktop(this: FlutterDriverHost, caps: Record<string, any>) {
  const nextSocket = await connectSocket.call(this, this._connectedVmServiceUrl!, caps, {
    setupTimeoutMs,
    preferredIsolateId: this._socket?.isolateId,
  });
  this._socket?.dispose();
  this._socket = nextSocket;
}

/** Disposes the session socket and leaves the application running. */
export function detachNativeDesktop(this: FlutterDriverHost) {
  this._socket?.dispose();
  this._socket = null;
  this._nativeDesktop = false;
}
