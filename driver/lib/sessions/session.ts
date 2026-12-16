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

  const previous = this._socket;
  // A VM-only session keeps the old connection until the new one is up
  if (previous && !session.vmOnly) {
    try {
      previous.close();
    } catch {}
    this._socket = null;
  }
  try {
    this._socket = await session.connect({clearLog, preferredIsolateId: previous?.isolateId});
    if (session.vmOnly) {
      previous?.dispose();
    }
  } finally {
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
  caps,
  w3cCaps: W3CDriverCaps,
) {
  try {
    const platform = findPlatform(caps);
    if (!platform) {
      throw this.log.errorWithException(new Error(unsupportedPlatformMessage(caps.platformName)));
    }
    const {session, socket, resultCaps} = await platform.start(this, caps, w3cCaps);
    this._platformSession = session;
    this._socket = socket;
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
