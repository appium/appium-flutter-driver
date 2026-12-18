import type {StringRecord, W3CDriverCaps} from '@appium/types';
import type {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';

import {errorMessage, normalizePlatformName} from '../util/index.js';
import type {IsolateSocket} from '../vm/isolate_socket.js';
import type {LogMonitor} from '../vm/log-monitor.js';
import {connectSocket, startVmServiceLogMonitor, waitForVmServiceUrl} from '../vm/observatory.js';
import {MobileSession} from './mobile-session.js';
import type {
  ConnectOptions,
  Platform,
  PlatformCaps,
  PlatformHost,
  PlatformSession,
  StartedPlatform,
} from './platform.js';

const VM_SERVICE_PORT_EXTRA = `vm-service-port`;
const DISABLE_SERVICE_AUTH_CODES_EXTRA = `disable-service-auth-codes`;

/** An Android session: UiAutomator2 serves the native commands, and the Dart VM Service is reached through adb. */
export class AndroidSession extends MobileSession<AndroidUiautomator2Driver> implements PlatformSession {
  public readonly label = 'Android';
  /** @inheritdoc */
  public readonly servesWebViewItself = false;
  // Share an in-flight removal with stop. Retry a transient failure only once.
  private readonly forwardedPorts = new Map<string, Promise<void> | 'retry' | null>();
  private stopped = false;

  /** Connects an Android session to the Dart VM Service. */
  public async connect({clearLog = false}: ConnectOptions = {}): Promise<void> {
    this.transport.detach();
    const connect = async () => {
      const url = await this.resolveVmServiceUrl();
      this.vmServiceUrl = url;
      return await connectSocket.call({log: this.log}, url, this.caps);
    };

    const reused = clearLog && this.logMonitor ? await this.tryPreviousVmAnnouncement(this.logMonitor, connect) : null;
    this.transport.attach(reused ?? (await connect()));
  }

  /** Resolves the Dart VM Service WebSocket URL and configures ADB port forwarding. */
  public async resolveVmServiceUrl(): Promise<string> {
    const caps: StringRecord = this.caps;
    let urlObject: URL;
    if (caps.observatoryWsUri) {
      urlObject = new URL(caps.observatoryWsUri);
      urlObject.protocol = `ws`;

      // defaults to skip the port-forwarding as backward compatibility
      if (caps.skipPortForward === undefined || caps.skipPortForward) {
        return urlObject.toJSON();
      }
    } else {
      if (!this.logMonitor) {
        throw new Error(
          `The mandatory logcat service must be running in order to initialize the Flutter driver. ` +
            `Have you disabled it in capabilities?`,
        );
      }

      urlObject = await waitForVmServiceUrl(this.logMonitor, caps.maxRetryCount, caps.retryBackoffTime);
    }
    const remotePort = urlObject.port;
    const localPort: string = caps.forwardingPort ?? remotePort;

    urlObject.port = localPort;
    if (this.stopped) {
      throw new Error('The session was stopped while forwarding the Dart VM Service port');
    }
    await this.native.adb.forwardPort(localPort, remotePort);
    this.forwardedPorts.set(localPort, null);
    if (this.stopped) {
      await this.removeForward(localPort);
      throw new Error('The session was stopped while forwarding the Dart VM Service port');
    }
    for (const previous of this.forwardedPorts.keys()) {
      if (previous !== localPort) {
        await this.removeForward(previous);
      }
    }
    if (this.stopped) {
      throw new Error('The session was stopped while forwarding the Dart VM Service port');
    }
    if (!caps.observatoryWsUri && this.native.adb.adbHost) {
      urlObject.host = this.native.adb.adbHost;
    }
    return urlObject.toJSON();
  }

  /** Removes the port forward, which may be gone already, and stops the log monitor and the VM connection. */
  public async stop(): Promise<void> {
    this.stopped = true;
    this.stopLogMonitor();
    this.transport.dispose();
    for (const port of this.forwardedPorts.keys()) {
      await this.removeForward(port);
    }
  }

  private async removeForward(port: string): Promise<void> {
    const pending = this.forwardedPorts.get(port);
    if (pending !== null && pending !== 'retry') {
      return pending;
    }
    const removal = this.releasePort(port, pending === 'retry');
    this.forwardedPorts.set(port, removal);
    return removal;
  }

  private async releasePort(port: string, retry: boolean): Promise<void> {
    try {
      await this.native.adb.removePortForward(port);
      this.forwardedPorts.delete(port);
    } catch (e) {
      const message = errorMessage(e);
      if (/listener ['"]?tcp:\d+['"]? not found/i.test(message)) {
        this.forwardedPorts.delete(port);
        return;
      }
      if (retry || this.stopped) {
        this.forwardedPorts.delete(port);
      } else {
        this.forwardedPorts.set(port, 'retry');
      }
      this.log.warn(`Could not remove the port forward for ${port}: ${message}`);
    }
  }

  private async tryPreviousVmAnnouncement(
    monitor: LogMonitor,
    connect: () => Promise<IsolateSocket>,
  ): Promise<IsolateSocket | null> {
    const caps = this.caps;
    // Start listening for a fresh announcement before checking the previous process with ADB.
    const previous = monitor.lastMatch;
    monitor.reset();
    const appPackage = caps.appPackage ?? this.native.opts.appPackage;
    const logcatPid = previous?.message.match(/^\d{2}-\d{2}\s+[\d:.]+\s+(\d+)\s+\d+\s+[VDIWEF]\s/)?.[1];
    if (!logcatPid || !appPackage || caps.observatoryWsUri) {
      return null;
    }

    try {
      const runningPids = await this.native.adb.listAppProcessIds(appPackage);
      if (!runningPids.includes(Number(logcatPid)) || monitor.lastMatch) {
        return null;
      }
      monitor.restoreLastMatch(previous);
      return await connect();
    } catch (e) {
      this.log.debug(`Could not reuse the previous Android VM service URL: ${errorMessage(e)}`);
      // Keep any newer announcement for the caller's next connection attempt.
      if (monitor.lastMatch === previous) {
        monitor.clearlastMatch();
      }
      return null;
    }
  }
}

/** Android: UiAutomator2 as the native driver, the VM service port pinned through launch intent extras. */
export class AndroidPlatform implements Platform {
  /** Whether the platform name is `android`. */
  public readonly platformNames = ['android'];

  public matches(caps: PlatformCaps): boolean {
    return normalizePlatformName(caps.platformName) === 'android';
  }

  /** Starts the UiAutomator2 session and connects to the Dart VM Service. */
  public async start(host: PlatformHost, caps: Record<string, any>, w3cCaps: W3CDriverCaps): Promise<StartedPlatform> {
    host.log.info(`Starting an Android proxy session`);
    injectDartVmServicePortIntentArgs(caps, w3cCaps);
    if (typeof caps.dartVmServicePort === `number`) {
      host.log.info(
        `Pinning Dart VM Service to port ${caps.dartVmServicePort} via the vm-service-port launch-intent extra`,
      );
    }
    const {AndroidUiautomator2Driver} = await import('appium-uiautomator2-driver');
    const androiddriver = new AndroidUiautomator2Driver();
    const session = new AndroidSession(androiddriver, caps, host.log);
    if (!caps.observatoryWsUri) {
      androiddriver.eventEmitter.once('syslogStarted', (syslog) => {
        session.logMonitor = startVmServiceLogMonitor(syslog);
      });
    }
    try {
      await androiddriver.createSession(w3cCaps);

      // the session starts without any apps
      if (caps.app === undefined && caps.appPackage === undefined) {
        return {session};
      }
      await session.connect();
      return {session};
    } catch (e) {
      await session.stop();
      throw e;
    }
  }
}

/**
 * Pins the VM service port through the launch intent extras, as iOS does through its launch arguments.
 * The merged arguments go to `alwaysMatch` of the UiAutomator2 capabilities, and `firstMatch` loses the key.
 */
function injectDartVmServicePortIntentArgs(caps: Record<string, any>, w3cCaps: W3CDriverCaps): void {
  const port = caps.dartVmServicePort;
  if (typeof port !== 'number') {
    return;
  }
  const injected = `--ei ${VM_SERVICE_PORT_EXTRA} ${port} --ez ${DISABLE_SERVICE_AUTH_CODES_EXTRA} true`;
  const merge = (existing: unknown): string => {
    const base =
      typeof existing === 'string'
        ? existing
            .replace(/--ei\s+vm-service-port\s+\d+/g, ' ')
            .replace(/--ez\s+disable-service-auth-codes\s+true/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        : '';
    return base ? `${base} ${injected}` : injected;
  };
  w3cCaps.alwaysMatch ??= {};
  w3cCaps.alwaysMatch['appium:optionalIntentArguments'] = merge(caps.optionalIntentArguments);
  for (const firstMatch of w3cCaps.firstMatch ?? []) {
    delete firstMatch['appium:optionalIntentArguments'];
  }
}
