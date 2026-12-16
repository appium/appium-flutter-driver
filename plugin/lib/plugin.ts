import type {ExternalDriver} from '@appium/types';
import {errors} from 'appium/driver.js';
import {BasePlugin} from 'appium/plugin.js';
import {net} from 'appium/support.js';

import {extractFlutterCaps, type FlutterOptions, platformOf, getResultCap, type W3CCaps} from './capabilities.js';
import type {CommandHost} from './commands/host.js';
import {type Commands, commands} from './commands/index.js';
import {FLUTTER_CAP, FLUTTER_CONTEXT} from './constants.js';
import {builtInPlatforms} from './platforms/index.js';
import type {Platform, PlatformDevice} from './platforms/platform.js';
import {FlutterSession} from './session.js';
import type {Next} from './types.js';

/**
 * Adds a `FLUTTER` context to the sessions of the supported platforms (Android, iOS);
 * commands there go to the app's Flutter driver extension.
 */
// Merged with an interface that types the mixed-in commands (see the end of the file)
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export class FlutterPlugin extends BasePlugin implements CommandHost {
  /** @internal Options of the session; set only when it opted in with `appium:flutter`. */
  _options?: FlutterOptions;
  /** @internal The connection to the app's Dart VM service. */
  _session?: FlutterSession;
  /** @internal Whether the session is in the `FLUTTER` context. */
  _inFlutterContext = false;
  /** @internal The device of the session; set only when it opted in. */
  _device?: PlatformDevice;
  private resultAppId?: string;

  /** Opts the session in when `appium:flutter` is set; otherwise passes through. */
  async createSession(next: Next, driver: ExternalDriver, caps: W3CCaps): Promise<unknown> {
    const {options, source, caps: strippedCaps} = extractFlutterCaps(caps);
    if (!options || source === undefined) {
      return await next();
    }
    const platformName = platformOf(strippedCaps);
    const platforms = this.platforms();
    const platform = platformName === undefined ? undefined : platforms.find((p) => p.matches(platformName));
    if (!platform) {
      throw new errors.SessionNotCreatedError(
        `'${FLUTTER_CAP}' supports ${platforms.map((p) => p.label).join(' and ')} sessions only ` +
          `(platformName: ${platformName ?? 'not set'})`,
      );
    }
    const plan = await platform.plan({caps: strippedCaps, options});
    // Pin the VM service port at launch, so no log has to be scanned for its URL
    const devicePort = options.vmServiceUrl ? undefined : (options.vmServicePort ?? (await this.allocatePort()));
    // next() reuses this very caps object, so patch it in place to keep the rest of the plugin chain running.
    Object.assign(
      caps,
      devicePort === undefined ? strippedCaps : plan.pinVmServicePort(strippedCaps, source, devicePort),
    );
    const result = (await next()) as {value?: unknown; error?: Error};
    if (result.error || !Array.isArray(result.value)) {
      return result;
    }
    const [sessionId, resultCaps] = result.value as [string, unknown];
    let device: PlatformDevice;
    try {
      device = await plan.attach({resultCaps, requestCaps: caps, hostDriver: hostDriverOf(driver, sessionId)});
    } catch (err) {
      await this.abandon(driver, sessionId);
      throw err instanceof Error ? new errors.SessionNotCreatedError(err.message) : err;
    }
    this._device = device;
    this.resultAppId = getResultCap(resultCaps, device.appIdCap);
    this._options = options;
    this._session = new FlutterSession({
      bridge: device.bridge,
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

  /** The platforms a session can run on; overridable in tests. */
  protected platforms(): Platform[] {
    return builtInPlatforms({allocatePort: () => this.allocatePort()});
  }

  /** A free port for the VM service; overridable in tests. */
  protected async allocatePort(): Promise<number> {
    return await net.getFreePort();
  }

  /**
   * App id: the option, then the host's result, then (in commands, where `driver` is the host) its options.
   * @internal For the command mixins.
   */
  _appId(driver?: ExternalDriver): string | undefined {
    const opts = (driver as {opts?: Record<string, unknown>} | undefined)?.opts;
    const fromHost = this._device ? opts?.[this._device.appIdCap] : undefined;
    return (
      this._options?.appId ?? this.resultAppId ?? (typeof fromHost === 'string' && fromHost ? fromHost : undefined)
    );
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
    this._device = undefined;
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
