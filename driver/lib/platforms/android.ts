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

// Match ADB's bind errors independently of the localized OS message.
const PORT_UNAVAILABLE = /cannot rebind\b|cannot bind listener\b/i;
const isPort = (port: string) => /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;

type Forward = {local: string; remote: string};

/** An Android session: UiAutomator2 serves the native commands, and the Dart VM Service is reached through adb. */
export class AndroidSession extends MobileSession<AndroidUiautomator2Driver> implements PlatformSession {
  public readonly label = 'Android';
  /** @inheritdoc */
  public readonly servesWebViewItself = false;
  private stopped = false;
  private forward: Forward | null = null;

  /** Connects an Android session to the Dart VM Service. */
  public async connect({clearLog = false}: ConnectOptions = {}): Promise<void> {
    this.transport.detach();
    const connect = async () => {
      const url = await this.resolveVmServiceUrl();
      this.checkRunning();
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
    urlObject.port = await this.forwardVmService(urlObject.port);
    if (!caps.observatoryWsUri && this.native.adb.adbHost) {
      urlObject.host = this.native.adb.adbHost;
    }
    return urlObject.toJSON();
  }

  /** Stops the transport before releasing the port. An allocation in flight releases itself. */
  public async stop(): Promise<void> {
    this.stopped = true;
    this.stopLogMonitor();
    this.transport.dispose();
    this.vmServiceUrl = null;
    const previous = this.forward;
    this.forward = null;
    if (previous) {
      await this.releaseForward(previous);
    }
  }

  private checkRunning(): void {
    if (this.stopped) {
      throw new Error('The Android session was stopped while forwarding the Dart VM service port');
    }
  }

  /** TCP forwards for this device only, keyed by host port. */
  private async deviceForwards(): Promise<Map<string, string>> {
    const adb = this.native.adb;
    const forwards = new Map<string, string>();
    for (const line of await adb.getForwardList()) {
      const [device, from, to] = line.trim().split(/\s+/);
      if (device === adb.curDeviceId && /^tcp:\d+$/.test(from) && /^tcp:\d+$/.test(to)) {
        forwards.set(from.slice(4), to.slice(4));
      }
    }
    return forwards;
  }

  private async releaseForward({local, remote}: Forward): Promise<void> {
    try {
      if ((await this.deviceForwards()).get(local) !== remote) {
        this.log.debug(`Skipping removal of tcp:${local}. The forward is gone or has changed owners.`);
        return;
      }
    } catch (e) {
      this.log.debug(`Could not list ADB forwards. Trying to remove tcp:${local} directly. ${errorMessage(e)}`);
    }
    try {
      await this.native.adb.removePortForward(local);
    } catch (e) {
      this.log.warn(`Could not remove the port forward for ${local}: ${errorMessage(e)}`);
    }
  }

  private async forwardVmService(remote: string): Promise<string> {
    this.checkRunning();
    const previous = this.forward;
    if (previous) {
      const owned = (await this.deviceForwards()).get(previous.local) === previous.remote;
      this.checkRunning();
      if (owned && previous.remote === remote) {
        return previous.local;
      }
      this.forward = null;
      this.vmServiceUrl = null;
      if (owned) {
        await this.native.adb.removePortForward(previous.local);
      }
    }

    const local = await this.allocateForward(remote);
    if (this.stopped) {
      await this.releaseForward({local, remote});
      this.checkRunning();
    }
    this.forward = {local, remote};
    return local;
  }

  private async allocateForward(remote: string): Promise<string> {
    const {forwardingPort} = this.caps;
    const adb = this.native.adb;
    const forward = (port: string) => {
      this.checkRunning();
      return adb.adbExec(['forward', '--no-rebind', `tcp:${port}`, `tcp:${remote}`]);
    };
    const preferred = String(forwardingPort ?? remote);
    let before: Map<string, string> | undefined;
    if (preferred !== '0') {
      try {
        await forward(preferred);
        return preferred;
      } catch (err) {
        if (!PORT_UNAVAILABLE.test(errorMessage(err))) {
          throw err;
        }
        before = await this.deviceForwards();
        this.checkRunning();
        const target = before.get(preferred);
        if (target === remote) {
          return preferred;
        }
        if (target) {
          // A previous run on this device may have died before removing its forward.
          await adb.removePortForward(preferred);
          await forward(preferred);
          return preferred;
        }
        if (forwardingPort != null) {
          throw err;
        }
        this.log.info(`Host port ${preferred} cannot be bound. Asking ADB to allocate a Dart VM service port.`);
      }
    }

    // Some ADB versions print diagnostics around the port or return no output.
    before ??= await this.deviceForwards();
    const output = await forward('0');
    const allocated = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .findLast(isPort);
    if (allocated) {
      return allocated;
    }
    const added = [...(await this.deviceForwards())].filter(
      ([local, target]) => target === remote && isPort(local) && !before.has(local),
    );
    if (added.length === 1) {
      return added[0][0];
    }
    throw new Error(
      'ADB returned an invalid port for tcp:0. Update Android SDK Platform-Tools or set appium:forwardingPort to a nonzero port.',
    );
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
      this.checkRunning();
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
    let started = false;
    try {
      await androiddriver.createSession(w3cCaps);
      started = true;

      // the session starts without any apps
      if (caps.app === undefined && caps.appPackage === undefined) {
        return {session};
      }
      await session.connect();
      return {session};
    } catch (e) {
      await session.stop();
      // The outer driver does not own the native session until start() returns.
      if (started) {
        try {
          await androiddriver.deleteSession();
        } catch (cleanupError) {
          host.log.warn(`Could not delete the Android proxy session: ${errorMessage(cleanupError)}`);
        }
      }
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
