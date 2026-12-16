import type {StringRecord, W3CDriverCaps} from '@appium/types';
import type {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';

import {PLATFORM} from '../platform.js';
import type {IsolateSocket} from '../sessions/isolate_socket.js';
import type {LogMonitor} from '../sessions/log-monitor.js';
import {connectSocket, startVmServiceLogMonitor, waitForVmServiceUrl} from '../sessions/observatory.js';
import {MobileSession} from './mobile-session.js';
import type {ConnectOptions, Platform, PlatformHost, PlatformSession, StartedPlatform} from './platform.js';

const VM_SERVICE_PORT_EXTRA = `vm-service-port`;
const DISABLE_SERVICE_AUTH_CODES_EXTRA = `disable-service-auth-codes`;

/** An Android session: UiAutomator2 serves the native commands, and the Dart VM Service is reached through adb. */
export class AndroidSession extends MobileSession<AndroidUiautomator2Driver> implements PlatformSession {
  /** @inheritdoc */
  public readonly servesWebViewItself = false;
  private forwardedPort: string | null = null;

  /** Connects an Android session to the Dart VM Service. */
  public async connect({clearLog = false}: ConnectOptions = {}): Promise<IsolateSocket> {
    const connect = async () => {
      const url = await this.resolveVmServiceUrl();
      this.vmServiceUrl = url;
      return await connectSocket.call({log: this.log}, url, this.caps);
    };

    if (clearLog && this.logMonitor) {
      const socket = await this.tryPreviousVmAnnouncement(this.logMonitor, connect);
      if (socket) {
        return socket;
      }
    }
    return await connect();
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
    this.forwardedPort = localPort;
    urlObject.port = localPort;
    await this.native.adb.forwardPort(localPort, remotePort);
    if (!caps.observatoryWsUri && this.native.adb.adbHost) {
      urlObject.host = this.native.adb.adbHost;
    }
    return urlObject.toJSON();
  }

  /** Removes the port forward, which may be gone already, and stops the log monitor. */
  public async stop(): Promise<void> {
    this.stopLogMonitor();
    if (!this.forwardedPort) {
      return;
    }
    try {
      await this.native.adb?.removePortForward(this.forwardedPort);
    } catch (e) {
      this.log.warn(`Could not remove the port forward for ${this.forwardedPort}: ${e.message}`);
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
      this.log.debug(`Could not reuse the previous Android VM service URL: ${e.message}`);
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
  public matches(platformName: string): boolean {
    return platformName === PLATFORM.ANDROID;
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
        return {session, socket: null};
      }
      return {session, socket: await session.connect()};
    } catch (e) {
      await session.stop();
      throw e;
    }
  }
}

/**
 * Android analogue of iOS's `injectDartVmServicePortFlags`. iOS injects engine switches via
 * `processArguments`; Android has no such launch-args channel, but Flutter's Android embedding
 * (`FlutterShellArgs.fromIntent`) reads two launch-intent extras:
 *
 *   * `vm-service-port` (int) → the `--vm-service-port=<port>` engine switch — binds the Dart VM
 *     service to that exact port instead of a random one.
 *   * `disable-service-auth-codes` (bool) → `--disable-service-auth-codes` — drops the random
 *     auth-code path so the well-known `ws://<host>:<port>/ws` URL is reachable.
 *
 * uiautomator2 appends `optionalIntentArguments` to the `am start` that launches the app, so when
 * `dartVmServicePort` is set we add `--ei vm-service-port <port> --ez disable-service-auth-codes
 * true` to the launch arguments. UiAutomator2 receives the cloned `w3cCaps`. Write the merged
 * arguments to its `alwaysMatch` and remove that key from `firstMatch` to avoid duplicate keys.
 * Preserve other intent extras and replace any existing VM service port with the requested port.
 *
 * @param caps The processed capabilities of the driver session.
 * @param w3cCaps The raw W3C capabilities forwarded to UiAutomator2.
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
