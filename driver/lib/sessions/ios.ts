import {setTimeout as delay} from 'node:timers/promises';

import type {W3CDriverCaps} from '@appium/types';
import {XCUITestDriver} from 'appium-xcuitest-driver';

import type {FlutterDriver} from '../driver.js';
import type {IsolateSocket} from './isolate_socket.js';
import {LogMonitor} from './log-monitor.js';
import type {LogEntry} from './log-monitor.js';
import {connectSocket, extractObservatoryUrl, OBSERVATORY_URL_PATTERN} from './observatory.js';

const LOCALHOST = `127.0.0.1`;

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
  // Session cleanup must also reach XCUITest if the subsequent VM attachment fails.
  this.proxydriver = iosdriver;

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
  await stopIOSPortForwarding.call(this);
  const observatoryWsUri = await getObservatoryWsUri.call(this, iosdriver, caps, clearLog);
  this.connectedVmServiceUrl = observatoryWsUri;
  try {
    return await connectSocket.call(this, observatoryWsUri, caps, {preferredIsolateId});
  } catch (err) {
    await stopIOSPortForwarding.call(this);
    throw err;
  }
}

export async function stopIOSPortForwarding(this: FlutterDriver): Promise<void> {
  const forwarder = this.iosPortForwarder;
  this.iosPortForwarder = null;
  if (forwarder) {
    try {
      await forwarder.stop();
    } catch (err) {
      this.log.warn(`Could not stop iOS port forwarding: ${err.message}`);
    }
  }
}

/**
 * Reads iOS device logs until the Flutter observatory WebSocket URL is found.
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
      // If `dartVmServicePort` is set, the engine was instructed to bind to
      // that exact port at launch via the flags injected by
      // `injectDartVmServicePortFlags`. The syslog line normally confirms this,
      // but iOS unified-logging privacy filters can silently drop the Flutter
      // framework's "Dart VM service is listening on …" line on some launches.
      // Fall back to the requested port — the engine is reachable there.
      if (typeof caps.dartVmServicePort === 'number') {
        this.log.info(
          `LogMonitor scan exhausted; falling back to ` +
            `dartVmServicePort=${caps.dartVmServicePort} from capabilities`,
        );
        urlObject = new URL(`ws://${LOCALHOST}:${caps.dartVmServicePort}/ws`);
      } else {
        throw new Error(
          `No observatory URL matching to '${OBSERVATORY_URL_PATTERN}' was found in the device log. ` +
            `Please make sure the application under test is configured properly according to ` +
            `https://github.com/appium/appium-flutter-driver#usage and that it does not crash on startup.`,
        );
      }
    } else {
      urlObject = extractObservatoryUrl(lastMatch) as URL;
    }
  }
  if (!proxydriver.isRealDevice()) {
    this.log.info(`Running on iOS simulator`);
    return urlObject.toJSON();
  }

  const remotePort = Number(urlObject.port || 80);
  const localPort = caps.forwardingPort ?? remotePort;
  const forwarder = await proxydriver.remoteXPCFacade.createDevicePortForwarder(localPort, remotePort);
  forwarder.on('upstreamConnectError', (err) => this.log.debug(`Cannot connect to device port ${remotePort}: ${err}`));
  try {
    await forwarder.start();
  } catch (err) {
    throw new Error(`Cannot listen on the local port ${localPort}. Original error: ${err.message}`, {cause: err});
  }
  this.iosPortForwarder = forwarder;
  this.log.info(`Forwarding the remote port ${remotePort} to the local port ${localPort}`);
  urlObject.hostname = LOCALHOST;
  urlObject.port = String(localPort);
  return urlObject.toJSON();
}

async function ensureDeviceLogCaptureStarted(
  this: FlutterDriver,
  iosdriver: XCUITestDriver,
  caps: Record<string, any>,
): Promise<void> {
  if (caps.observatoryWsUri || this._logmon) {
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
