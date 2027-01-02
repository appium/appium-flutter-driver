import type {StringRecord, W3CDriverCaps} from '@appium/types';
import type {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';

import {errorMessage, normalizePlatformName} from '../util/index.js';
import type {IsolateSocket} from '../vm/isolate_socket.js';
import type {LogMonitor} from '../vm/log-monitor.js';
import {connectSocket, startVmServiceLogMonitor, waitForVmServiceUrl} from '../vm/observatory.js';
import {forwardSecuritySettings, MobileSession} from './mobile-session.js';
import type {
  ConnectOptions,
  Platform,
  PlatformCaps,
  PlatformHost,
  PlatformSession,
  StartedPlatform,
} from './platform.js';

interface ForwardBinding {
  serial?: string;
  remote: string;
}

const VM_SERVICE_PORT_EXTRA = `vm-service-port`;
const DISABLE_SERVICE_AUTH_CODES_EXTRA = `disable-service-auth-codes`;

/** An Android session: UiAutomator2 serves the native commands, and the Dart VM Service is reached through adb. */
export class AndroidSession extends MobileSession<AndroidUiautomator2Driver> implements PlatformSession {
  public readonly label = 'Android';
  /** @inheritdoc */
  public readonly servesWebViewItself = false;
  private readonly forwardedPorts = new Map<string, ForwardBinding[]>();
  private readonly retryRemoval = new Set<string>();
  // Serialize replacements and shutdown so an old removal cannot race a new binding.
  private forwarding = Promise.resolve();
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
    const localPort = String(caps.forwardingPort ?? remotePort);
    urlObject.port = localPort;
    await this.queueForwarding(() => this.replaceForward(localPort, remotePort));
    this.assertRunning();
    if (!caps.observatoryWsUri && this.native.adb.adbHost) {
      urlObject.host = this.native.adb.adbHost;
    }
    return urlObject.toJSON();
  }

  /** Drain port changes before the native driver tears down ADB. */
  public async stop(): Promise<void> {
    this.stopped = true;
    this.stopLogMonitor();
    this.transport.dispose();
    await this.queueForwarding(async () => {
      for (const [port, binding] of this.forwardedPorts) {
        await this.removeForward(port, binding);
      }
    });
  }

  private async queueForwarding(operation: () => Promise<void>): Promise<void> {
    const previous = this.forwarding;
    const done = Promise.withResolvers<void>();
    this.forwarding = done.promise;
    await previous;
    try {
      await operation();
    } finally {
      done.resolve();
    }
  }

  private assertRunning(): void {
    if (this.stopped) {
      throw new Error('The session was stopped while forwarding the Dart VM Service port');
    }
  }

  private async replaceForward(local: string, remote: string): Promise<void> {
    this.assertRunning();
    const adb = this.native.adb;
    const binding = {serial: adb.curDeviceId, remote};
    // A client timeout can follow a successful bind. Check ownership before removing
    // an ambiguous forward so we don't remove an unrelated listener on a busy port.
    try {
      await adb.forwardPort(local, remote);
    } catch (error) {
      // Either the previous target or the requested one can be live after a timeout.
      const candidates = [...(this.forwardedPorts.get(local) ?? []), binding];
      this.forwardedPorts.set(local, candidates);
      await this.removeForward(local, candidates, binding);
      throw error;
    }
    this.forwardedPorts.set(local, [binding]);
    this.retryRemoval.delete(local);
    this.assertRunning();
    for (const [port, previous] of this.forwardedPorts) {
      if (port !== local) {
        await this.removeForward(port, previous);
      }
    }
  }

  private async removeForward(
    port: string,
    candidates: ForwardBinding[],
    failedAttempt?: ForwardBinding,
  ): Promise<void> {
    const adb = this.native.adb;
    try {
      // ADB can restart and another session can reuse the local port before cleanup.
      const lines = await adb.getForwardList();
      const match = candidates.find(({serial, remote}) =>
        lines.some((line) => {
          const [device, from, to] = line.trim().split(/\s+/);
          return device === serial && from === `tcp:${port}` && to === `tcp:${remote}`;
        }),
      );
      // Candidates are ordered oldest first, so an unchanged target stays usable
      // even if the failed request was for the same remote port.
      if (failedAttempt && match && match !== failedAttempt) {
        this.forwardedPorts.set(port, [match]);
        this.retryRemoval.delete(port);
        return;
      }
      if (match && match.serial === adb.curDeviceId) {
        await adb.removePortForward(port);
      } else if (match || candidates.some(({serial}) => !serial)) {
        this.log.warn(`Skipping cleanup of ADB forward tcp:${port}: device serial is unknown or has changed`);
      }
    } catch (error) {
      const message = errorMessage(error);
      if (!/listener ['"]?tcp:\d+['"]? not found/i.test(message)) {
        if (!this.stopped && !this.retryRemoval.has(port)) {
          this.retryRemoval.add(port);
          this.log.warn(`Could not remove the port forward for ${port}: ${message}`);
          return;
        }
        this.log.warn(`ADB forward tcp:${port} may still be active after final cleanup failed: ${message}`);
      }
    }
    this.forwardedPorts.delete(port);
    this.retryRemoval.delete(port);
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
    forwardSecuritySettings(androiddriver, host);
    const session = new AndroidSession(androiddriver, caps, host.log);
    if (!caps.observatoryWsUri) {
      androiddriver.eventEmitter.once('syslogStarted', (syslog) => {
        session.logMonitor = startVmServiceLogMonitor(syslog);
      });
    }
    let nativeStarted = false;
    try {
      await androiddriver.createSession(w3cCaps);
      nativeStarted = true;

      // the session starts without any apps
      if (caps.app === undefined && caps.appPackage === undefined) {
        return {session};
      }
      await session.connect();
      return {session};
    } catch (e) {
      await session.rollbackStart(nativeStarted);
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
