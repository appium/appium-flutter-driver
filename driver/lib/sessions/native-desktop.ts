import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../driver.js';
import {connectSocket} from './observatory.js';

const setupTimeoutMs = 30000;

export async function startNativeDesktopSession(this: FlutterDriver, caps: Record<string, any>) {
  const uri = URL.canParse(caps.observatoryWsUri) ? new URL(caps.observatoryWsUri) : null;
  if (!uri || !['ws:', 'wss:'].includes(uri.protocol)) {
    throw new errors.SessionNotCreatedError(
      'Native desktop sessions require appium:observatoryWsUri with a ws:// or wss:// Dart VM Service URL',
    );
  }
  if (uri.hostname === 'localhost') {
    // Pin the loopback address before opening the connection.
    uri.hostname = '127.0.0.1';
  } else if (!/^127(?:\.\d{1,3}){3}$/.test(uri.hostname) && uri.hostname !== '[::1]') {
    if (!this.isFeatureEnabled('remote_vm_service')) {
      throw new errors.SessionNotCreatedError(
        'Remote Dart VM Service URLs require --allow-insecure=flutter:remote_vm_service',
      );
    }
  }
  try {
    this.socket = await connectSocket.call(this, uri.href, caps, {setupTimeoutMs});
  } catch (err) {
    throw new errors.SessionNotCreatedError(err.message);
  }
  this.nativeDesktop = true;
  this.connectedVmServiceUrl = uri.href;
}

export async function reconnectNativeDesktop(this: FlutterDriver, caps: Record<string, any>) {
  const nextSocket = await connectSocket.call(this, this.connectedVmServiceUrl!, caps, {
    setupTimeoutMs,
    preferredIsolateId: this.socket?.isolateId,
  });
  this.socket?.dispose();
  this.socket = nextSocket;
}

export function detachNativeDesktop(this: FlutterDriver) {
  this.socket?.dispose();
  this.socket = null;
  this.nativeDesktop = false;
}
