import {once} from 'node:events';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

import type {W3CDriverCaps} from '@appium/types';
import {XCUITestDriver} from 'appium-xcuitest-driver';
import {net as appiumNet} from 'appium/support.js';

import {errorMessage, normalizePlatformName} from '../util/index.js';
import {DEFAULT_BACKOFF_TIME_MS, DEFAULT_MAX_RETRY_COUNT} from '../vm/log-monitor.js';
import {connectSocket, startVmServiceLogMonitor, waitForVmServiceUrl} from '../vm/observatory.js';
import {deviceTools} from './ios-device.js';
import {MobileSession} from './mobile-session.js';
import type {
  ConnectOptions,
  Platform,
  PlatformCaps,
  PlatformHost,
  PlatformSession,
  StartedPlatform,
} from './platform.js';

const LOCALHOST = `127.0.0.1`;
const activeForwardingSockets = new WeakMap<net.Server, Set<net.Socket>>();

// How often a pinned port is polled until the engine listens on it
const PINNED_PORT_POLL_MS = 500;
const VM_SERVICE_PORT_FLAG = `--vm-service-port`;
const DISABLE_SERVICE_AUTH_CODES_FLAG = `--disable-service-auth-codes`;

const isPortPinned = (caps: Record<string, any>) =>
  !caps.observatoryWsUri && typeof caps.dartVmServicePort === 'number';

/** An iOS session: XCUITest serves the native commands; a real device's VM service port is forwarded over usbmux. */
export class IosSession extends MobileSession<XCUITestDriver> implements PlatformSession {
  public readonly label = 'iOS';
  /** @inheritdoc */
  public readonly servesWebViewItself = true;
  private readonly shutdown = new AbortController();
  private localServer: net.Server | null = null;

  /** Connects an iOS session to the Dart VM Service. */
  public async connect({clearLog = false}: ConnectOptions = {}): Promise<void> {
    this.assertRunning('connecting to the Dart VM Service');
    const caps = this.caps;
    const previousIsolateId = this.transport.detach()?.isolateId;
    const preferredIsolateId = previousIsolateId ?? (this.vmServiceUrl ? caps.isolateId : undefined);
    const observatoryWsUri = await this.resolveVmServiceUrl(clearLog);
    this.vmServiceUrl = observatoryWsUri;
    if (!isPortPinned(caps)) {
      this.transport.attach(await connectSocket.call({log: this.log}, observatoryWsUri, caps, {preferredIsolateId}));
      return;
    }
    // The log announcement used to tell when the engine is listening; now the pinned port is polled instead.
    // One deadline covers the connection attempts and the isolate discovery of each of them.
    const deadline =
      Date.now() + (caps.maxRetryCount ?? DEFAULT_MAX_RETRY_COUNT) * (caps.retryBackoffTime ?? DEFAULT_BACKOFF_TIME_MS);
    let socket: Awaited<ReturnType<typeof connectSocket>>;
    for (;;) {
      this.assertRunning('connecting to the Dart VM Service');
      try {
        const setupTimeoutMs = Math.max(1, deadline - Date.now());
        socket = await connectSocket.call({log: this.log}, observatoryWsUri, caps, {
          preferredIsolateId,
          setupTimeoutMs,
        });
        break;
      } catch (e) {
        this.assertRunning('connecting to the Dart VM Service');
        if (deadline - Date.now() <= PINNED_PORT_POLL_MS) {
          throw e;
        }
        try {
          await delay(PINNED_PORT_POLL_MS, undefined, {signal: this.shutdown.signal});
        } catch (delayErr) {
          if (delayErr instanceof Error && delayErr.name === 'AbortError') {
            this.assertRunning('connecting to the Dart VM Service');
          }
          throw delayErr;
        }
      }
    }
    // Outside the retry loop: a transport stopped meanwhile must fail, not poll again
    this.transport.attach(socket);
  }

  /**
   * Resolves the Flutter VM service WebSocket URL: the pinned `dartVmServicePort`, or the one
   * announced in the iOS device log.
   */
  public async resolveVmServiceUrl(clearLog: boolean = false): Promise<string> {
    const caps = this.caps;
    if (clearLog) {
      this.logMonitor?.reset();
    }

    let urlObject;
    if (caps.observatoryWsUri) {
      urlObject = new URL(caps.observatoryWsUri);
      urlObject.protocol = `ws`;

      // defaults to skip the port-forwarding as backward compatibility
      if (caps.skipPortForward === undefined || caps.skipPortForward) {
        return urlObject.toJSON();
      }
    } else if (isPortPinned(caps)) {
      // The engine binds to this exact port without auth codes (see `injectDartVmServicePortFlags`), so the
      // URL is known. Scanning the device log is not needed; it can come up empty (e.g. diagnosticd is off).
      this.log.info(`Using the pinned dartVmServicePort=${caps.dartVmServicePort}`);
      urlObject = new URL(`ws://${LOCALHOST}:${caps.dartVmServicePort}/ws`);
    } else {
      if (!this.logMonitor) {
        throw new Error(
          `The mandatory syslog service must be running in order to initialize the Flutter driver. ` +
            `Have you disabled it in capabilities?`,
        );
      }

      urlObject = await waitForVmServiceUrl(this.logMonitor, caps.maxRetryCount, caps.retryBackoffTime);
    }
    if (!this.native.isRealDevice()) {
      this.log.info(`Running on iOS simulator`);
      return urlObject.toJSON();
    }

    const remotePort = urlObject.port;
    // The port of a URL is a string, and the forwarding port a capability: checks need a number
    const localPort = Number(caps.forwardingPort ?? remotePort);
    urlObject.port = `${localPort}`;

    this.log.info(`Running on iOS real device`);
    await this.forwardPort(localPort, Number(remotePort));
    this.assertRunning();
    return urlObject.toJSON();
  }

  /** XCUITest's RemoteXPC pasteboard takes raw strings for text and URLs. */
  public usesTextClipboard(payload: {mode?: string; contentType?: string} | undefined): boolean {
    return payload?.mode === 'xpc' && [undefined, 'plaintext', 'url'].includes(payload.contentType);
  }

  /**
   * Launches the app on a real device, with the arguments and the environment.
   * @throws If the launch fails, for example because the device has no RemoteXPC tunnel.
   */
  public async launchApp(bundleId: string, args: string[] = [], env: Record<string, string> = {}): Promise<void> {
    const udid = this.caps.udid;
    this.log.info(
      `Launching app ${bundleId} with arguments ${JSON.stringify(args)} and env ${JSON.stringify(env)} on device ${udid}`,
    );
    try {
      await deviceTools.launchApp(udid, bundleId, args, env);
    } catch (err) {
      throw new Error(
        `Failed to launch '${bundleId}'. Launching needs a RemoteXPC tunnel for the device: ` +
          `start it with 'sudo appium driver run xcuitest tunnel-creation'. Original error: ${errorMessage(err)}`,
        {cause: err},
      );
    }
  }

  /** Closes the local forwarding server, and stops the device log monitor and the VM connection. */
  public async stop(): Promise<void> {
    this.shutdown.abort();
    this.stopLogMonitor();
    this.transport.dispose();
    this.localServer?.close();
    this.localServer = null;
  }

  /** Retries the device-log capture that XCUITest can fail to start, until the monitor exists. */
  public async ensureDeviceLogCaptureStarted(): Promise<void> {
    // A pinned port needs no log; polling the port replaces the announcement
    if (this.caps.observatoryWsUri || isPortPinned(this.caps) || this.logMonitor) {
      return;
    }

    // XCUITest can continue after a transient failure to start simctl log streaming.
    // A successful retry emits syslogStarted and installs the VM service log monitor.
    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts && !this.logMonitor && !this.shutdown.signal.aborted; attempt += 1) {
      this.log.warn(
        `Device-log capture did not start during session create; retrying (attempt ${attempt}/${maxAttempts})`,
      );
      try {
        await delay(2000, undefined, {signal: this.shutdown.signal});
      } catch (delayErr) {
        if (delayErr instanceof Error && delayErr.name === 'AbortError') {
          return;
        }
        throw delayErr;
      }
      if (this.shutdown.signal.aborted || this.logMonitor) {
        return;
      }
      try {
        await this.native.startLogCapture();
      } catch (e) {
        this.log.debug(`startLogCapture retry ${attempt} failed: ${(e as Error).stack ?? e}`);
      }
    }

    if (!this.logMonitor && !this.shutdown.signal.aborted) {
      this.log.warn(`Device-log capture still not started after ${maxAttempts} retries.`);
    }
  }

  private assertRunning(action = 'forwarding the Dart VM Service port'): void {
    if (this.shutdown.signal.aborted) {
      throw new Error(`The session was stopped while ${action}`);
    }
  }

  private async forwardPort(localPort: number, remotePort: number): Promise<void> {
    const udid = this.native.opts.udid!;
    this.assertRunning();
    await this.requireFreePort(localPort);
    this.assertRunning();
    const openSockets = new Set<net.Socket>();
    const server = net.createServer(async (localSocket) => {
      openSockets.add(localSocket);
      localSocket.once(`close`, () => openSockets.delete(localSocket));
      let remoteSocket;
      try {
        remoteSocket = await deviceTools.connectPort(udid, remotePort);
      } catch {
        localSocket.destroy();
        return;
      }

      const destroyCommChannel = () => {
        remoteSocket.unpipe(localSocket);
        localSocket.unpipe(remoteSocket);
      };
      remoteSocket.once(`close`, () => {
        destroyCommChannel();
        localSocket.destroy();
      });
      remoteSocket.on('error', (e) => this.log.debug(e));

      localSocket.once(`end`, destroyCommChannel);
      localSocket.once(`close`, () => {
        destroyCommChannel();
        remoteSocket.destroy();
      });
      localSocket.on('error', (e) => this.log.warn(e.message));
      localSocket.pipe(remoteSocket);
      remoteSocket.pipe(localSocket);
    });
    this.localServer = server;
    const listeningPromise = once(server, 'listening', {signal: this.shutdown.signal});
    activeForwardingSockets.set(server, openSockets);
    server.listen(localPort);
    try {
      await listeningPromise;
    } catch (e) {
      if (this.localServer === server) {
        this.localServer = null;
      }
      if (e instanceof Error && e.name === 'AbortError') {
        this.assertRunning();
      }
      throw new Error(`Cannot listen on the local port ${localPort}. Original error: ${errorMessage(e)}`, {
        cause: e,
      });
    }

    this.log.info(`Forwarding the remote port ${remotePort} to the local port ${localPort}`);
  }

  private async requireFreePort(port: number): Promise<void> {
    // Try to close existing local server if it exists
    if (this.localServer) {
      this.log.info(`Closing existing local server on port ${port}`);
      const serverToClose = this.localServer;
      this.localServer = null;
      for (const sock of activeForwardingSockets.get(serverToClose) ?? []) {
        sock.destroy();
      }
      await new Promise<void>((resolve) => {
        serverToClose.close((err) => {
          if (err) {
            this.log.error(`Error occurred while closing the local server: ${errorMessage(err)}`);
            return resolve(); // Resolve even if there's an error to avoid hanging
          }
          this.log.info(`Previous local server closed`);
          resolve();
        });
      });
    }
    if ((await appiumNet.checkPortStatus(port, {host: LOCALHOST})) !== `open`) {
      return;
    }
    this.log.warn(`Port #${port} is busy. Did you quit the previous driver session(s) properly?`);
    throw new Error(
      `The port :${port} is occupied by an other process. ` +
        `You can either quit that process or select another free port.`,
    );
  }
}

/** iOS: XCUITest as the native driver, the VM service port pinned through the launch arguments. */
export class IosPlatform implements Platform {
  /** Whether the platform name is `ios`. */
  public readonly platformNames = ['ios'];

  public matches(caps: PlatformCaps): boolean {
    return normalizePlatformName(caps.platformName) === 'ios';
  }

  /** Starts the XCUITest session and connects to the Dart VM Service. */
  public async start(host: PlatformHost, caps: Record<string, any>, w3cCaps: W3CDriverCaps): Promise<StartedPlatform> {
    host.log.info(`Starting an iOS proxy session`);
    injectDartVmServicePortFlags(caps, w3cCaps);
    const iosdriver = new XCUITestDriver({} as ConstructorParameters<typeof XCUITestDriver>[0]);
    const session = new IosSession(iosdriver, caps, host.log);
    if (!caps.observatoryWsUri && !isPortPinned(caps)) {
      iosdriver.eventEmitter.once('syslogStarted', (syslog) => {
        session.logMonitor = startVmServiceLogMonitor(syslog);
      });
    }
    let nativeStarted = false;
    try {
      await iosdriver.createSession(w3cCaps);
      nativeStarted = true;

      // the session starts without any apps
      if (caps.app === undefined && caps.bundleId === undefined) {
        return {session};
      }

      await session.ensureDeviceLogCaptureStarted();
      await session.connect();
      return {session};
    } catch (e) {
      await session.rollbackStart(nativeStarted);
      throw e;
    }
  }
}

/**
 * Pin the port and disable auth codes so the driver can connect to /ws without reading syslog.
 * XCUITest receives the raw W3C capabilities, so copy the updated launch arguments to
 * alwaysMatch and remove duplicate keys from firstMatch.
 */
function injectDartVmServicePortFlags(caps: Record<string, any>, w3cCaps: W3CDriverCaps): void {
  const port = caps.dartVmServicePort;
  if (typeof port !== 'number') {
    return;
  }
  caps.processArguments ??= {};
  const existing: any[] = Array.isArray(caps.processArguments.args) ? caps.processArguments.args : [];
  const filtered = existing.filter((arg) => typeof arg !== 'string' || !arg.startsWith(`${VM_SERVICE_PORT_FLAG}=`));
  filtered.push(`${VM_SERVICE_PORT_FLAG}=${port}`);
  if (!filtered.some((arg) => typeof arg === 'string' && arg === DISABLE_SERVICE_AUTH_CODES_FLAG)) {
    filtered.push(DISABLE_SERVICE_AUTH_CODES_FLAG);
  }
  caps.processArguments.args = filtered;

  w3cCaps.alwaysMatch ??= {};
  w3cCaps.alwaysMatch['appium:processArguments'] = caps.processArguments;
  for (const firstMatch of w3cCaps.firstMatch ?? []) {
    delete firstMatch['appium:processArguments'];
  }
}
