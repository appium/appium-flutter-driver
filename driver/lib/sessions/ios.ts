import {once} from 'node:events';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

import type {W3CDriverCaps} from '@appium/types';
import {XCUITestDriver} from 'appium-xcuitest-driver';
import {net as appiumNet} from 'appium/support.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {deviceTools} from '../ios/device.js';
import type {IsolateSocket} from './isolate_socket.js';
import {DEFAULT_BACKOFF_TIME_MS, DEFAULT_MAX_RETRY_COUNT} from './log-monitor.js';
import {connectSocket, startVmServiceLogMonitor, waitForVmServiceUrl} from './observatory.js';

const LOCALHOST = `127.0.0.1`;
const activeForwardingSockets = new WeakMap<net.Server, Set<net.Socket>>();

// How often a pinned port is polled until the engine listens on it
const PINNED_PORT_POLL_MS = 500;
const VM_SERVICE_PORT_FLAG = `--vm-service-port`;
const DISABLE_SERVICE_AUTH_CODES_FLAG = `--disable-service-auth-codes`;

/**
 * Starts the iOS proxy driver and connects to the Dart VM Service.
 */
export async function startIOSSession(
  this: FlutterDriverHost,
  caps: Record<string, any>,
  w3cCaps: W3CDriverCaps,
): Promise<[XCUITestDriver, IsolateSocket | null]> {
  this.log.info(`Starting an iOS proxy session`);
  injectDartVmServicePortFlags(caps, w3cCaps);
  const iosdriver = new XCUITestDriver({} as ConstructorParameters<typeof XCUITestDriver>[0]);
  if (!caps.observatoryWsUri && !isPortPinned(caps)) {
    iosdriver.eventEmitter.once('syslogStarted', (syslog) => {
      this._logmon = startVmServiceLogMonitor(syslog);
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
 * Connects an iOS session to the Dart VM Service.
 */
export async function connectIOSSession(
  this: FlutterDriverHost,
  iosdriver: XCUITestDriver,
  caps: Record<string, any>,
  clearLog: boolean = false,
  previousIsolateId?: string | number,
): Promise<IsolateSocket> {
  const preferredIsolateId = previousIsolateId ?? (this._connectedVmServiceUrl ? caps.isolateId : undefined);
  const observatoryWsUri = await getObservatoryWsUri.bind(this)(iosdriver, caps, clearLog);
  this._connectedVmServiceUrl = observatoryWsUri;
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
  this: FlutterDriverHost,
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

    urlObject = await waitForVmServiceUrl(this._logmon, caps.maxRetryCount, caps.retryBackoffTime);
  }
  if (!proxydriver.isRealDevice()) {
    this.log.info(`Running on iOS simulator`);
    return urlObject.toJSON();
  }

  const remotePort = urlObject.port;
  // The port of a URL is a string, and the forwarding port a capability: checks need a number
  const localPort = Number(caps.forwardingPort ?? remotePort);
  urlObject.port = `${localPort}`;

  this.log.info(`Running on iOS real device`);
  const udid = proxydriver.opts.udid!;
  await requireFreePort.bind(this)(localPort);
  const openSockets = new Set<net.Socket>();
  this._localServer = net.createServer(async (localSocket) => {
    openSockets.add(localSocket);
    localSocket.once(`close`, () => openSockets.delete(localSocket));
    let remoteSocket;
    try {
      remoteSocket = await deviceTools.connectPort(udid, Number(remotePort));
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
  const listeningPromise = once(this._localServer, 'listening');
  activeForwardingSockets.set(this._localServer, openSockets);
  this._localServer.listen(localPort);
  try {
    await listeningPromise;
  } catch (e) {
    this._localServer = null;
    throw new Error(`Cannot listen on the local port ${localPort}. Original error: ${e.message}`, {
      cause: e,
    });
  }

  this.log.info(`Forwarding the remote port ${remotePort} to the local port ${localPort}`);

  return urlObject.toJSON();
}

async function ensureDeviceLogCaptureStarted(
  this: FlutterDriverHost,
  iosdriver: XCUITestDriver,
  caps: Record<string, any>,
): Promise<void> {
  // A pinned port needs no log; polling the port replaces the announcement
  if (caps.observatoryWsUri || isPortPinned(caps) || this._logmon) {
    return;
  }

  // XCUITest can continue after a transient failure to start simctl log streaming.
  // A successful retry emits syslogStarted and installs the VM service log monitor.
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
    this.log.warn(`Device-log capture still not started after ${maxAttempts} retries.`);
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

async function requireFreePort(this: FlutterDriverHost, port: number) {
  // Try to close existing local server if it exists
  if (this._localServer) {
    this.log.info(`Closing existing local server on port ${port}`);
    const serverToClose = this._localServer;
    this._localServer = null;
    if (this._socket) {
      try {
        this._socket.close();
      } catch {}
      this._socket = null;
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
  if ((await appiumNet.checkPortStatus(port, {host: LOCALHOST})) !== `open`) {
    return;
  }
  this.log.warn(`Port #${port} is busy. Did you quit the previous driver session(s) properly?`);
  throw new Error(
    `The port :${port} is occupied by an other process. ` +
      `You can either quit that process or select another free port.`,
  );
}
