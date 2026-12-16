import type {ExternalDriver} from '@appium/types';
import {errors} from 'appium/driver.js';
import {BasePlugin} from 'appium/plugin.js';
import {net} from 'appium/support.js';

import {
  extractFlutterCaps,
  type FlutterOptions,
  pinAndroidVmServicePort,
  pinIosVmServicePort,
  platformOf,
  requestCap,
  resultCap,
  type W3CCaps,
} from './capabilities.js';
import type {CommandHost} from './commands/host.js';
import {type Commands, commands} from './commands/index.js';
import {FLUTTER_CAP, FLUTTER_CONTEXT} from './constants.js';
import {AndroidBridge} from './device/android.js';
import type {DeviceBridge} from './device/bridge.js';
import {isSimulator, SimulatorBridge} from './device/simulator.js';
import {FlutterSession} from './session.js';
import type {Next} from './types.js';

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1'];

/** What a device bridge is built from. */
export interface BridgeSpec {
  /** The platform of the device. */
  platform: 'android' | 'ios';
  /** Serial (Android) or UDID (iOS) of the device, from the driver's session result. */
  udid?: string;
  /** Port of the adb server (Android). */
  adbPort?: number;
  /** Host of the adb server (Android). */
  remoteAdbHost?: string;
}

/** Adds a `FLUTTER` context to UiAutomator2 and XCUITest (simulator) sessions; commands there go to the app's Flutter driver extension. */
// Merged with an interface that types the mixed-in commands (see the end of the file)
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export class FlutterPlugin extends BasePlugin implements CommandHost {
  /** @internal Options of the session; set only when it opted in with `appium:flutter`. */
  _options?: FlutterOptions;
  /** @internal The connection to the app's Dart VM service. */
  _session?: FlutterSession;
  /** @internal Whether the session is in the `FLUTTER` context. */
  _inFlutterContext = false;
  /** @internal The launch arguments of the driver session, with the pinned VM service port. */
  _intentArguments?: string;
  /** @internal The platform of the session; set only when it opted in. */
  _platform?: BridgeSpec['platform'];
  private resultAppId?: string;

  /** Opts the session in when `appium:flutter` is set; otherwise passes through. */
  async createSession(next: Next, driver: ExternalDriver, caps: W3CCaps): Promise<unknown> {
    const {options, source, caps: strippedCaps} = extractFlutterCaps(caps);
    if (!options || source === undefined) {
      return await next();
    }
    const platform = this.targetPlatform(strippedCaps);
    if (!platform) {
      throw new errors.SessionNotCreatedError(
        `'${FLUTTER_CAP}' supports Android and iOS sessions only (platformName: ${platformOf(strippedCaps) ?? 'not set'})`,
      );
    }
    const android = platform === 'android';
    const adbPort = android ? (options.adbPort ?? numberOrUndefined(requestCap(strippedCaps, 'adbPort'))) : undefined;
    const remoteAdbHost = android
      ? (options.remoteAdbHost ?? stringOrUndefined(requestCap(strippedCaps, 'remoteAdbHost')))
      : undefined;
    if (remoteAdbHost && !LOCAL_HOSTS.includes(remoteAdbHost) && !options.vmServiceUrl) {
      // adb opens the forward on the machine of its server, which this host cannot reach
      throw new errors.SessionNotCreatedError(
        `With 'remoteAdbHost' (${remoteAdbHost}) the VM service port cannot be forwarded to this host: ` +
          `forward it yourself and set '${FLUTTER_CAP}.vmServiceUrl'`,
      );
    }
    // Pin the VM service port at launch, so no log has to be scanned for its URL
    const devicePort = options.vmServiceUrl ? undefined : (options.vmServicePort ?? (await this.allocatePort()));
    // next() reuses this very caps object, so patch it in place to keep the rest of the plugin chain running.
    const pin = android ? pinAndroidVmServicePort : pinIosVmServicePort;
    Object.assign(caps, devicePort === undefined ? strippedCaps : pin(strippedCaps, source, devicePort));
    const result = (await next()) as {value?: unknown; error?: Error};
    if (result.error || !Array.isArray(result.value)) {
      return result;
    }
    const [sessionId, resultCaps] = result.value as [string, unknown];
    const udid = resultCap(resultCaps, 'udid');
    if (!android) {
      const problem = await this.iosProblem(udid);
      if (problem) {
        await this.abandon(driver, sessionId);
        throw new errors.SessionNotCreatedError(problem);
      }
    }
    const bridge = this.createBridge({platform, udid, adbPort, remoteAdbHost});
    this._platform = platform;
    this.resultAppId = resultCap(resultCaps, android ? 'appPackage' : 'bundleId');
    if (android) {
      // The driver echoes what it was given; fall back to the request (pinned port included) if it does not
      this._intentArguments =
        resultCap(resultCaps, 'optionalIntentArguments') ??
        stringOrUndefined(requestCap(caps, 'optionalIntentArguments'));
    }
    this._options = options;
    this._session = new FlutterSession({
      bridge,
      log: this.log,
      connectTimeout: options.connectTimeout,
      devicePort,
      vmServiceUrl: options.vmServiceUrl,
      isolateId: options.isolateId,
    });
    if (options.initialContext === FLUTTER_CONTEXT) {
      try {
        await this._session.ensureConnected(this._appId(hostDriverOf(driver, sessionId)));
      } catch (err) {
        await this.abandon(driver, sessionId);
        throw err instanceof Error ? new errors.SessionNotCreatedError(err.message) : err;
      }
      this._inFlutterContext = true;
    }
    return result;
  }

  /** Ends the plugin's part of the session, then the driver session. */
  async deleteSession(next: Next): Promise<unknown> {
    await this.stopSession();
    return await next();
  }

  /** Ends the plugin's part of the session when the driver session dies. */
  async onUnexpectedShutdown(): Promise<void> {
    await this.stopSession();
  }

  /** The supported platform the capabilities ask for, if any; overridable in tests. */
  protected targetPlatform(caps: W3CCaps): BridgeSpec['platform'] | undefined {
    const name = platformOf(caps);
    return name === 'android' || name === 'ios' ? name : undefined;
  }

  /** Why the iOS device cannot be used (real devices are not supported yet), if it cannot; overridable in tests. */
  protected async iosProblem(udid: string | undefined): Promise<string | undefined> {
    if (!udid) {
      return 'The XCUITest driver did not report the UDID of the device';
    }
    if (!(await isSimulator(udid))) {
      return `'${FLUTTER_CAP}' supports iOS simulators only for now (device ${udid})`;
    }
    return undefined;
  }

  /** A free port for the VM service; overridable in tests. */
  protected async allocatePort(): Promise<number> {
    return await net.getFreePort();
  }

  /** Device access for the session; overridable in tests. */
  protected createBridge(spec: BridgeSpec): DeviceBridge {
    if (spec.platform === 'ios') {
      return new SimulatorBridge({udid: spec.udid as string});
    }
    return new AndroidBridge({...spec, allocatePort: () => this.allocatePort()});
  }

  /**
   * App id: the option, then the host's result, then (in commands, where `driver` is the host) its options.
   * @internal For the command mixins.
   */
  _appId(driver?: ExternalDriver): string | undefined {
    const opts = (driver as {opts?: Record<string, unknown>} | undefined)?.opts;
    const fromHost = [opts?.appPackage, opts?.bundleId].find((v) => typeof v === 'string' && v !== '');
    return this._options?.appId ?? this.resultAppId ?? (fromHost as string | undefined);
  }

  /**
   * The connected session; only valid in the `FLUTTER` context.
   * @internal For the command mixins.
   */
  async _activeSession(driver: ExternalDriver): Promise<FlutterSession> {
    if (!this._session || !this._inFlutterContext) {
      throw new errors.InvalidContextError(`Switch to the ${FLUTTER_CONTEXT} context first`);
    }
    await this._session.ensureConnected(this._appId(driver));
    return this._session;
  }

  /** Ends a driver session that was created, but cannot be used with the plugin. */
  private async abandon(driver: ExternalDriver, sessionId: string): Promise<void> {
    await this.stopSession();
    await driver.deleteSession(sessionId).catch((e: Error) => this.log.warn(`Could not end the session: ${e}`));
  }

  private async stopSession(): Promise<void> {
    const session = this._session;
    this._session = undefined;
    this._options = undefined;
    this._inFlutterContext = false;
    this._intentArguments = undefined;
    this._platform = undefined;
    this.resultAppId = undefined;
    await session?.close().catch((err) => this.log.warn(`Could not stop the Flutter session cleanly: ${err}`));
  }
}

// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export interface FlutterPlugin extends Commands {}
// The command signatures merge into the class above; the implementations are assigned here
Object.assign(FlutterPlugin.prototype, commands);

/** The driver that serves the session; in `createSession` the plugin gets the umbrella driver, which knows it. */
function hostDriverOf(driver: ExternalDriver, sessionId: string): ExternalDriver | undefined {
  const umbrella = driver as {driverForSession?: (id: string) => ExternalDriver | null};
  return umbrella.driverForSession?.(sessionId) ?? undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}
