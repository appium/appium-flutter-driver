import {once} from 'node:events';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

import type {W3CDriverCaps} from '@appium/types';
import {utilities} from 'appium-ios-device';
import {XCUITestDriver} from 'appium-xcuitest-driver';
import {checkPortStatus} from 'portscanner';

import type {FlutterDriver} from '../driver.js';
import type {IsolateSocket} from './isolate_socket.js';
import {DEFAULT_BACKOFF_TIME_MS, DEFAULT_MAX_RETRY_COUNT, LogMonitor} from './log-monitor.js';
import type {LogEntry} from './log-monitor.js';
import {connectSocket, extractObservatoryUrl, OBSERVATORY_URL_PATTERN} from './observatory.js';

const LOCALHOST = `127.0.0.1`;
const activeForwardingSockets = new WeakMap<net.Server, Set<net.Socket>>();

// How often a pinned port is polled until the engine listens on it
const PINNED_PORT_POLL_MS = 500;
const VM_SERVICE_PORT_FLAG = `--vm-service-port`;
const DISABLE_SERVICE_AUTH_CODES_FLAG = `--disable-service-auth-codes`;

/**
 * Starts the iOS proxy driver and connects to the Flutter observatory.
 */
export async function startIOSSession(
  this: FlutterDriver,
  caps: Record<string, any>,
  w3cCaps: W3CDriverCaps,
): Promise<[XCUITestDriver, IsolateSocket | null]> {
  this.log.info(`Starting an IOS proxy session`);
  injectDartVmServicePortFlags(caps, w3cCaps);
  const iosdriver = new XCUITestDriver({} as ConstructorParameters<typeof XCUITestDriver>[0]);
  if (!caps.observatoryWsUri) {
    iosdriver.eventEmitter.once('syslogStarted', (syslog) => {
      this._logmon = new LogMonitor(syslog, async (entry: LogEntry) => {
        if (extractObservatoryUrl(entry)) {
          this.log.debug(`Matched the syslog line '${entry.message}'`);
          return true;
        }
        return false;
      });
      this._logmon.start();
    });
  }
  await iosdriver.createSession(w3cCaps);

  // the session starts without any apps
  if (caps.app === undefined && caps.bundleId === undefined) {
    return [iosdriver, null];
  }

  await ensureDeviceLogCaptureStarted.bind(this)(iosdriver, caps);

  return [iosdriver, await connectIOSSession.bind(this)(iosdriver, caps)];
}

/**
 * Connects an iOS session to the Flutter observatory socket.
 */
export async function connectIOSSession(
  this: FlutterDriver,
  iosdriver: XCUITestDriver,
  caps: Record<string, any>,
  clearLog: boolean = false,
  previousIsolateId?: string | number,
): Promise<IsolateSocket> {
  const preferredIsolateId = previousIsolateId ?? (this.connectedVmServiceUrl ? caps.isolateId : undefined);
  const observatoryWsUri = await getObservatoryWsUri.bind(this)(iosdriver, caps, clearLog);
  this.connectedVmServiceUrl = observatoryWsUri;
  if (!isPortPinned(caps)) {
    return await connectSocket.bind(this)(observatoryWsUri, caps, {preferredIsolateId});
  }
  // The log announcement used to tell when the engine is listening; now the pinned port is polled instead.
  // One deadline covers the connection attempts and the isolate discovery of each of them.
  const deadline =
    Date.now() + (caps.maxRetryCount ?? DEFAULT_MAX_RETRY_COUNT) * (caps.retryBackoffTime ?? DEFAULT_BACKOFF_TIME_MS);
  for (;;) {
    try {
      const setupTimeoutMs = Math.max(1, deadline - Date.now());
      return await connectSocket.bind(this)(observatoryWsUri, caps, {preferredIsolateId, setupTimeoutMs});
    } catch (e) {
      if (deadline - Date.now() <= PINNED_PORT_POLL_MS) {
        throw e;
      }
      await delay(PINNED_PORT_POLL_MS);
    }
  }
}

const isPortPinned = (caps: Record<string, any>) =>
  !caps.observatoryWsUri && typeof caps.dartVmServicePort === 'number';

/**
 * Resolves the Flutter VM service WebSocket URL: the pinned `dartVmServicePort`, or the one
 * announced in the iOS device log.
 */
export async function getObservatoryWsUri(
  this: FlutterDriver,
  proxydriver: XCUITestDriver,
  caps: Record<string, any>,
  clearLog: boolean = false,
): Promise<string> {
  if (clearLog) {
    this._logmon?.reset();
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
    if (!this._logmon) {
      throw new Error(
        `The mandatory syslog service must be running in order to initialize the Flutter driver. ` +
          `Have you disabled it in capabilities?`,
      );
    }

    let lastMatch: LogEntry | null = null;
    try {
      lastMatch = await this._logmon.waitForLastMatchExist(caps.maxRetryCount, caps.retryBackoffTime);
    } catch (e) {
      this.log.error(e);
    }
    if (!lastMatch) {
      throw new Error(
        `No observatory URL matching to '${OBSERVATORY_URL_PATTERN}' was found in the device log. ` +
          `Please make sure the application under test is configured properly according to ` +
          `https://github.com/appium/appium-flutter-driver#usage and that it does not crash on startup.`,
      );
    }
    urlObject = extractObservatoryUrl(lastMatch) as URL;
  }
  if (!proxydriver.isRealDevice()) {
    this.log.info(`Running on iOS simulator`);
    return urlObject.toJSON();
  }

  const remotePort = urlObject.port;
  const localPort = caps.forwardingPort ?? remotePort;
  urlObject.port = localPort;

  this.log.info(`Running on iOS real device`);
  const {udid} = proxydriver.opts;
  await requireFreePort.bind(this)(localPort);
  const openSockets = new Set<net.Socket>();
  this.localServer = net.createServer(async (localSocket) => {
    openSockets.add(localSocket);
    localSocket.once(`close`, () => openSockets.delete(localSocket));
    let remoteSocket;
    try {
      remoteSocket = await utilities.connectPort(udid, remotePort);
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
  const listeningPromise = once(this.localServer, 'listening');
  activeForwardingSockets.set(this.localServer, openSockets);
  this.localServer.listen(localPort);
  try {
    await listeningPromise;
  } catch (e) {
    this.localServer = null;
    throw new Error(`Cannot listen on the local port ${localPort}. Original error: ${e.message}`, {
      cause: e,
    });
  }

  this.log.info(`Forwarding the remote port ${remotePort} to the local port ${localPort}`);

  process.on(`beforeExit`, () => {
    this.localServer?.close();
    this.localServer = null;
  });
  return urlObject.toJSON();
}

async function ensureDeviceLogCaptureStarted(
  this: FlutterDriver,
  iosdriver: XCUITestDriver,
  caps: Record<string, any>,
): Promise<void> {
  // A pinned port needs no log; polling the port replaces the announcement
  if (caps.observatoryWsUri || isPortPinned(caps) || this._logmon) {
    return;
  }

  // appium-xcuitest starts the device-log capture by spawning `xcrun simctl spawn <udid> log`
  // stream`, which on loaded CI simulators intermittently fails to start ("The process did not
  // start within 10000ms") or hits a transient "Simulator is not running". appium swallows that
  // error ("Continuing without capturing device logs") without retrying, leaving `this._logmon`
  // unset — and since the Dart VM Service URL binds a random, auth-coded port that can only be read
  // from that log, getObservatoryWsUri() below would throw "mandatory syslog service must be
  // running". Re-invoke the capture a few times: a success re-emits `syslogStarted`, which the
  // once-handler registered above turns into `this._logmon`. Only the log-discovery path needs it.
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts && !this._logmon; attempt += 1) {
    this.log.warn(
      `Device-log capture did not start during session create; retrying (attempt ${attempt}/${maxAttempts})`,
    );
    await delay(2000);
    try {
      await iosdriver.startLogCapture();
    } catch (e) {
      this.log.debug(`startLogCapture retry ${attempt} failed: ${(e as Error).stack ?? e}`);
    }
  }

  if (!this._logmon) {
    this.log.warn(
      `Device-log capture still not started after ${maxAttempts} retries; ` +
        `getObservatoryWsUri will fall back to dartVmServicePort if set, otherwise fail.`,
    );
  }
}

/**
 * If `dartVmServicePort` capability is set, mutate `caps.processArguments.args`
 * so the Flutter engine binds the Dart VM service to that exact port at launch,
 * with auth codes disabled so the well-known fallback URL is reachable.
 *
 * Two flags are injected:
 *   * `--vm-service-port=<port>` — tells the engine which port to bind.
 *     Requires Flutter >=3.10 (engine commit 396c7fd0bd, Jan 2023). The
 *     legacy `--observatory-port` alias is intentionally not injected here.
 *   * `--disable-service-auth-codes` — drops the random auth-code path
 *     component from the service URL. Without this, the engine binds to
 *     `http://127.0.0.1:<port>/<auth>/`, and a fallback constructed without
 *     observing the auth code would fail the WebSocket handshake.
 *
 * Any pre-existing `--vm-service-port=*` entries in `caps.processArguments.args`
 * are stripped first so this cap is the authoritative source for the port.
 * Other entries (including a user-supplied `--observatory-port=*`) are left
 * untouched.
 *
 * `caps` is the driver's own processed copy, while XCUITest is started from the
 * raw W3C capabilities in `w3cCaps`, so the resulting `processArguments` are
 * mirrored into its `alwaysMatch` (and dropped from `firstMatch` to
 * avoid a duplicate-key validation error). Otherwise the flags never reach the
 * app under test.
 *
 * If `dartVmServicePort` is not set, both `caps` and `w3cCaps` are left untouched.
 * @param caps The processed capabilities of the driver session.
 * @param w3cCaps The raw W3C capabilities forwarded to XCUITest.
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

async function requireFreePort(this: FlutterDriver, port: number) {
  // Try to close existing local server if it exists
  if (this.localServer) {
    this.log.info(`Closing existing local server on port ${port}`);
    const serverToClose = this.localServer;
    this.localServer = null;
    if (this.socket) {
      try {
        this.socket.close();
      } catch {}
      this.socket = null;
    }
    for (const sock of activeForwardingSockets.get(serverToClose) ?? []) {
      sock.destroy();
    }
    await new Promise<void>((resolve) => {
      serverToClose.close((err) => {
        if (err) {
          this.log.error(`Error occurred while closing the local server: ${err.message}`);
          return resolve(); // Resolve even if there's an error to avoid hanging
        }
        this.log.info(`Previous local server closed`);
        resolve();
      });
    });
  }
  if ((await checkPortStatus(port, LOCALHOST)) !== `open`) {
    return;
  }
  this.log.warn(`Port #${port} is busy. Did you quit the previous driver session(s) properly?`);
  throw new Error(
    `The port :${port} is occupied by an other process. ` +
      `You can either quit that process or select another free port.`,
  );
}
