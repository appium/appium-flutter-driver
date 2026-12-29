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

interface ForwardBinding {
  serial?: string;
  remote: string;
}

// `adb forward --no-rebind` reports these before it changes anything.
const PORT_UNAVAILABLE = /cannot rebind\b|cannot bind listener\b/i;
const VM_SERVICE_PORT_EXTRA = `vm-service-port`;
const DISABLE_SERVICE_AUTH_CODES_EXTRA = `disable-service-auth-codes`;

/** An Android session: UiAutomator2 serves the native commands, and the Dart VM Service is reached through adb. */
export class AndroidSession extends MobileSession<AndroidUiautomator2Driver> implements PlatformSession {
  public readonly label = 'Android';
  /** @inheritdoc */
  public readonly servesWebViewItself = false;
  private readonly forwardedPorts = new Map<string, ForwardBinding>();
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

  /**
   * Resolves the Dart VM Service WebSocket URL and configures ADB port forwarding.
   * Forwards of other ADB clients are never replaced. If the default host port is taken, ADB allocates a free one.
   *
   * @throws {Error} If `appium:forwardingPort` is not zero and cannot be bound, or if the session was stopped meanwhile
   */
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
    urlObject.port = await this.queueForwarding(() => this.replaceForward(remotePort, caps.forwardingPort));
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

  private async queueForwarding<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.forwarding;
    const done = Promise.withResolvers<void>();
    this.forwarding = done.promise;
    await previous;
    try {
      return await operation();
    } finally {
      done.resolve();
    }
  }

  private assertRunning(): void {
    if (this.stopped) {
      throw new Error('The session was stopped while forwarding the Dart VM Service port');
    }
  }

  private async replaceForward(remote: string, requested?: number): Promise<string> {
    this.assertRunning();
    const binding = {serial: this.native.adb.curDeviceId, remote};
    const {local, owned} = await this.bindForward(binding, requested);
    if (owned) {
      this.forwardedPorts.set(local, binding);
      this.retryRemoval.delete(local);
    }
    this.assertRunning();
    for (const [port, previous] of this.forwardedPorts) {
      if (port !== local) {
        await this.removeForward(port, previous);
      }
    }
    return local;
  }

  /** Binds the preferred host port, or one that ADB allocates. Only owned forwards may be removed later. */
  private async bindForward(binding: ForwardBinding, requested?: number): Promise<{local: string; owned: boolean}> {
    const preferred = String(requested ?? binding.remote);
    if (!requested && binding.serial) {
      const allocated = await this.findAllocatedForward(binding, preferred);
      if (allocated) {
        return {local: allocated, owned: true};
      }
    }
    if (preferred !== '0') {
      try {
        // A timeout cannot prove ownership, even if a matching forward exists.
        await this.native.adb.adbExec(['forward', '--no-rebind', `tcp:${preferred}`, `tcp:${binding.remote}`]);
        return {local: preferred, owned: true};
      } catch (error) {
        if (!PORT_UNAVAILABLE.test(errorMessage(error))) {
          throw error;
        }
        const current = await this.findForward(preferred);
        if (current && current.serial === binding.serial && current.target === `tcp:${binding.remote}`) {
          if (this.forwardedPorts.has(preferred)) {
            return {local: preferred, owned: true};
          }
          this.log.debug(`Reusing the existing ADB forward tcp:${preferred}. It will not be removed.`);
          return {local: preferred, owned: false};
        }
        // ADB has no conditional rebind. A different client can claim the port
        // after the lookup, even if the snapshot still shows our old target.
        if (requested !== undefined) {
          if (current && this.forwardedPorts.has(preferred)) {
            throw new Error(
              `Cannot safely change host port ${preferred} from ${current.target} to tcp:${binding.remote}. ` +
                'Start a new session with a free appium:forwardingPort or set it to 0 for automatic allocation.',
              {cause: error},
            );
          }
          const reason = current
            ? `It is already forwarded to ${current.target} on device ${current.serial}. If 'adb forward --list' shows ` +
              `a forward left over from an earlier session, remove it with 'adb forward --remove tcp:${preferred}'.`
            : `Check 'adb forward --list' and other processes that may use it. ${errorMessage(error).trim()}`;
          throw new Error(
            `Cannot forward host port ${preferred} to the Dart VM Service port ${binding.remote}. ` +
              `Free it or set appium:forwardingPort to another port. ${reason}`,
            {cause: error},
          );
        }
        this.log.info(`Host port ${preferred} cannot be bound. Asking ADB to allocate a port for the Dart VM Service.`);
      }
    }
    return {local: await this.allocateForward(binding.remote), owned: true};
  }

  /** Keep an allocated VM URL stable only while ADB still lists our original binding. */
  private async findAllocatedForward(binding: ForwardBinding, preferred: string): Promise<string | undefined> {
    for (const [local, owned] of this.forwardedPorts) {
      if (local !== preferred && owned.serial === binding.serial && owned.remote === binding.remote) {
        const current = await this.findForward(local);
        if (current && current.serial === binding.serial && current.target === `tcp:${binding.remote}`) {
          return local;
        }
      }
    }
  }

  private async allocateForward(remote: string): Promise<string> {
    const output = await this.native.adb.adbExec(['forward', 'tcp:0', `tcp:${remote}`]);
    // ADB can print diagnostics around the port.
    const port = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .findLast((line) => /^\d+$/.test(line) && Number(line) >= 1 && Number(line) <= 65535);
    if (!port) {
      throw new Error(
        `ADB did not report the port it allocated for the Dart VM Service. A forward to tcp:${remote} may remain, ` +
          `see 'adb forward --list'. Update Android SDK Platform-Tools or set appium:forwardingPort to a free port.`,
      );
    }
    return port;
  }

  private forgetForward(local: string): void {
    this.forwardedPorts.delete(local);
    this.retryRemoval.delete(local);
  }

  /** A successful lookup can disprove ownership. A later matching target cannot restore it. */
  private async lookupForward(local: string): Promise<{serial: string; target: string} | undefined> {
    const owned = this.forwardedPorts.get(local);
    for (const line of await this.native.adb.getForwardList()) {
      const [serial, from, target] = line.trim().split(/\s+/);
      if (from === `tcp:${local}`) {
        if (owned && (owned.serial !== serial || target !== `tcp:${owned.remote}`)) {
          this.forgetForward(local);
        }
        return {serial, target};
      }
    }
    this.forgetForward(local);
  }

  private async findForward(local: string): Promise<{serial: string; target: string} | undefined> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.lookupForward(local);
      } catch (error) {
        this.log.debug(`Could not check who holds host port ${local}: ${errorMessage(error)}`);
      }
    }
  }

  private async removeForward(port: string, binding: ForwardBinding): Promise<void> {
    const adb = this.native.adb;
    try {
      await this.lookupForward(port);
      if (!binding.serial || binding.serial !== adb.curDeviceId) {
        this.log.warn(`Skipping cleanup of ADB forward tcp:${port}: device serial is unknown or has changed`);
      } else if (this.forwardedPorts.has(port)) {
        await adb.removePortForward(port);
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
    this.forgetForward(port);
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
