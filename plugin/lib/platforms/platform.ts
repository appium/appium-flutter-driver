import type {ExternalDriver} from '@appium/types';

import type {CapsSource, FlutterOptions, W3CCaps} from '../capabilities.js';
import type {DeviceBridge} from '../device/bridge.js';
import type {FlutterSession} from '../session.js';
import type {Logger, Next} from '../types.js';

/** What a platform decides the session's setup on. */
export interface PlatformRequest {
  /** The requested capabilities, without `appium:flutter`. */
  caps: W3CCaps;
  /** The validated `appium:flutter` options. */
  options: FlutterOptions;
}

/** What a platform learns once the host driver has created the session. */
export interface PlatformAttachment {
  /** The capabilities the host driver returned. */
  resultCaps: unknown;
  /** The capabilities the host driver was given (the VM service port is pinned in them). */
  requestCaps: W3CCaps;
  /** The driver that serves the session, when the plugin can reach it. */
  hostDriver?: ExternalDriver;
}

/** A `mobile:` script the platform serves itself, because the host driver's own handling loses the VM service port. */
export interface ScriptCall {
  /** Continues with the host driver. */
  next: Next;
  /** The host driver. */
  driver: ExternalDriver;
  /** The arguments of the script. */
  args: unknown[];
  /** The session's connection to the app. */
  session: FlutterSession;
  /** The id of the app under test, when known. */
  appId?: string;
  /** The plugin's log. */
  log: Logger;
}

/** Serves a script, or hands it to the host driver with `call.next()`. */
export type ScriptHandler = (call: ScriptCall) => Promise<unknown>;

/** A device of a session, as far as the plugin has to know it. */
export interface PlatformDevice {
  /** Device access for the connection. */
  bridge: DeviceBridge;
  /** Name of the capability (and host driver option) that holds the app id, such as `appPackage`. */
  appIdCap: string;
  /** The scripts the platform serves, by the method name after `mobile:`; every other script goes to the host. */
  scripts: Readonly<Record<string, ScriptHandler>>;
}

/** What a platform does for one session. */
export interface PlatformPlan {
  /**
   * The capabilities with the VM service port pinned in the app's launch arguments.
   * @param caps The requested capabilities, without `appium:flutter`.
   * @param source Where `appium:flutter` was requested.
   * @param port The port the app serves its VM service on.
   */
  pinVmServicePort(caps: W3CCaps, source: CapsSource, port: number): W3CCaps;
  /**
   * Sets up the device once the host driver has created the session.
   * @throws When the device cannot be used; the plugin ends the session then.
   */
  attach(attachment: PlatformAttachment): Promise<PlatformDevice>;
}

/** A platform the plugin works on (Android, iOS, ...): everything that differs between them. */
export interface Platform {
  /** What the platform is called in messages. */
  readonly label: string;
  /** Whether the platform serves sessions with this `platformName` (lower-cased). */
  matches(platformName: string): boolean;
  /**
   * Checks the request, including the options of the platform (`platformOptions`), and prepares the session.
   * @throws A session creation error when the request cannot be served.
   */
  plan(request: PlatformRequest): Promise<PlatformPlan>;
}
