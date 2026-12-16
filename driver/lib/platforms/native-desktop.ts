import type {AppiumLogger} from '@appium/types';
import {errors} from 'appium/driver.js';

import {errorMessage} from '../error-message.js';
import {normalizePlatformName} from '../platform.js';
import {connectSocket} from '../vm/observatory.js';
import {DesktopVmTransport} from './desktop-vm-transport.js';
import {
  COMMANDS_WITHOUT_NATIVE_DRIVER,
  type Platform,
  type PlatformCaps,
  type PlatformHost,
  type PlatformSession,
  type StartedPlatform,
} from './platform.js';

const setupTimeoutMs = 30000;

/** Validates the VM endpoint before opening a socket. */
export function nativeDesktopEndpoint(value: string, host: Pick<PlatformHost, 'isFeatureEnabled'>): string {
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
    if (!host.isFeatureEnabled('remote_vm_service')) {
      throw new errors.SessionNotCreatedError(
        'Remote Dart VM Service URLs require --allow-insecure=flutter:remote_vm_service',
      );
    }
  }
  return uri.href;
}

/** A session that is attached to a Dart VM Service of a running desktop app and has no native driver. */
export class NativeDesktopSession implements PlatformSession {
  public readonly label = 'VM-only native desktop';
  public readonly native = null;
  public readonly servesWebViewItself = false;
  public readonly unsupportedCommands: ReadonlySet<string> = new Set([
    ...COMMANDS_WITHOUT_NATIVE_DRIVER,
    'back',
    'getOrientation',
    'getClipboard',
    'setClipboard',
  ]);
  public logMonitor = null;
  public readonly transport: DesktopVmTransport;

  constructor(
    public readonly vmServiceUrl: string,
    private readonly caps: Record<string, any>,
    private readonly log: AppiumLogger,
  ) {
    this.transport = new DesktopVmTransport(log);
  }

  /** Opens the VM connection, preserving the selected isolate while its driver extension is available. */
  public async connect(): Promise<void> {
    const socket = await connectSocket.call({log: this.log}, this.vmServiceUrl, this.caps, {
      setupTimeoutMs,
      preferredIsolateId: this.transport.socket?.isolateId,
    });
    // The old connection stays until the new one is up
    this.transport.attach(socket);
  }

  /** Disposes the session socket and leaves the application running. */
  public async stop(): Promise<void> {
    this.transport.dispose();
  }
}

/** Native desktop (macOS, Windows without a browser): attaches to the Dart VM Service URL of a running app. */
export class NativeDesktopPlatform implements Platform {
  public readonly platformNames = ['mac', 'windows'];

  public matches(caps: PlatformCaps): boolean {
    return this.platformNames.includes(normalizePlatformName(caps.platformName)) && !caps.browserName;
  }

  /** Validates `appium:observatoryWsUri` and connects to it. */
  public async start(host: PlatformHost, caps: Record<string, any>): Promise<StartedPlatform> {
    const session = new NativeDesktopSession(nativeDesktopEndpoint(caps.observatoryWsUri, host), caps, host.log);
    try {
      await session.connect();
      return {session};
    } catch (err) {
      throw new errors.SessionNotCreatedError(errorMessage(err));
    }
  }
}
