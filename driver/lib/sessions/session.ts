import type {W3CDriverCaps} from '@appium/types';

import type {FlutterDriverHost} from '../driver-host.js';
import {findPlatform, listPlatformNames} from '../platforms/index.js';

export const reConnectFlutterDriver = async function (
  this: FlutterDriverHost,
  caps: Record<string, any>,
  clearLog: boolean = true,
) {
  if (!caps.platformName) {
    throw this.log.errorWithException(new Error(`No platformName was given`));
  }
  if (!findPlatform(caps)) {
    throw this.log.errorWithException(new Error(unsupportedPlatformMessage(caps.platformName)));
  }
  const session = this._platformSession;
  if (!session) {
    throw this.log.errorWithException(new Error(`The ${caps.platformName} session was not started`));
  }

  try {
    await session.connect({clearLog});
  } catch (error) {
    // A failed desktop replacement can leave the original connection serving commands.
    if (this._platformSession === session && !session.transport.vm?.isConnected) {
      this._connectedVmServiceUrl = null;
    }
    throw error;
  }
  // Automatic WebSocket recovery must not invalidate a successfully attached endpoint.
  if (this._platformSession === session) {
    this._connectedVmServiceUrl = session.vmServiceUrl;
  }
};

function unsupportedPlatformMessage(platformName: string): string {
  return (
    `Unsupported platformName: ${platformName}. ` +
    `Only the following platforms are supported: ${listPlatformNames().join(', ')}`
  );
}

export const createSession: any = async function (
  this: FlutterDriverHost,
  sessionId: string,
  caps: Record<string, any>,
  w3cCaps: W3CDriverCaps,
) {
  try {
    const platform = findPlatform(caps);
    if (!platform) {
      throw this.log.errorWithException(new Error(unsupportedPlatformMessage(caps.platformName)));
    }
    const {session, resultCaps} = await platform.start(this, caps, w3cCaps);
    this._platformSession = session;
    this._connectedVmServiceUrl = session.vmServiceUrl;
    const proxy = session.native;
    if (proxy) {
      this._proxydriver = proxy;
      proxy.relaxedSecurityEnabled = this.relaxedSecurityEnabled;
      proxy.denyInsecure = this.denyInsecure;
      proxy.allowInsecure = this.allowInsecure;
    }
    return [sessionId, resultCaps ? {...this.opts, ...resultCaps} : this.opts];
  } catch (e) {
    await this.deleteSession();
    throw e;
  }
};
