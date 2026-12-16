import {errors} from 'appium/driver.js';

import {
  assertInteger,
  assertKnownPlatformOptions,
  assertNonEmptyString,
  type CapsSource,
  patchCapability,
  getRequestCap,
  getResultCap,
  type W3CCaps,
} from '../capabilities.js';
import {FLUTTER_CAP} from '../constants.js';
import {AndroidBridge} from '../device/android.js';
import type {LaunchableBridge} from '../device/bridge.js';
import {toW3cError} from '../error-mapping.js';
import type {
  Platform,
  PlatformAttachment,
  PlatformDevice,
  PlatformPlan,
  PlatformRequest,
  ScriptCall,
} from './platform.js';

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1'];
const OPTION_KEYS = ['adbPort', 'remoteAdbHost'];
const OPTIONAL_INTENT_ARGUMENTS_CAP = 'appium:optionalIntentArguments';

/** What an Android device bridge is made for. */
export interface AndroidBridgeSpec {
  /** Serial of the device, from the driver's session result. */
  udid?: string;
  /** Port of the adb server. */
  adbPort?: number;
  /** Host of the adb server. */
  remoteAdbHost?: string;
}

/** What an {@link AndroidPlatform} needs from the plugin. */
export interface AndroidPlatformOptions {
  /** A free port on this host. */
  allocatePort: () => Promise<number>;
  /** Creates the device bridge; one with its own `appium-adb` by default. */
  createBridge?: (spec: AndroidBridgeSpec) => LaunchableBridge;
}

/** Android (UiAutomator2): the VM service port is pinned through the start intent and forwarded with adb. */
export class AndroidPlatform implements Platform {
  /** What the platform is called in messages. */
  readonly label = 'Android';

  /** @param options What the platform needs from the plugin. */
  constructor(private readonly options: AndroidPlatformOptions) {}

  /** Whether the platform name is `android`. */
  matches(platformName: string): boolean {
    return platformName === 'android';
  }

  /**
   * Reads the adb server from the options (`adbPort`, `remoteAdbHost`) or the request; a remote one cannot be
   * forwarded through.
   */
  async plan({caps, options}: PlatformRequest): Promise<PlatformPlan> {
    assertKnownPlatformOptions(options.platformOptions, OPTION_KEYS);
    const {adbPort: optionPort, remoteAdbHost: optionHost} = options.platformOptions;
    if (optionPort !== undefined) {
      assertInteger('adbPort', optionPort, 1, 65535);
    }
    if (optionHost !== undefined) {
      assertNonEmptyString('remoteAdbHost', optionHost);
    }
    const adbPort = (optionPort as number | undefined) ?? numberOrUndefined(getRequestCap(caps, 'adbPort'));
    const remoteAdbHost = (optionHost as string | undefined) ?? stringOrUndefined(getRequestCap(caps, 'remoteAdbHost'));
    if (remoteAdbHost && !LOCAL_HOSTS.includes(remoteAdbHost) && !options.vmServiceUrl) {
      // adb opens the forward on the machine of its server, which this host cannot reach
      throw new errors.SessionNotCreatedError(
        `With 'remoteAdbHost' (${remoteAdbHost}) the VM service port cannot be forwarded to this host: ` +
          `forward it yourself and set '${FLUTTER_CAP}.vmServiceUrl'`,
      );
    }
    return {
      pinVmServicePort: pinAndroidVmServicePort,
      attach: async ({resultCaps, requestCaps}: PlatformAttachment): Promise<PlatformDevice> => {
        const spec = {udid: getResultCap(resultCaps, 'udid'), adbPort, remoteAdbHost};
        const bridge =
          this.options.createBridge?.(spec) ?? new AndroidBridge({...spec, allocatePort: this.options.allocatePort});
        // The driver echoes what it was given; fall back to the request (pinned port included) if it does not
        const intentArguments =
          getResultCap(resultCaps, 'optionalIntentArguments') ??
          stringOrUndefined(getRequestCap(requestCaps, 'optionalIntentArguments'));
        return {
          bridge,
          appIdCap: 'appPackage',
          scripts: {activateApp: (call) => activateApp(bridge, intentArguments ?? '', call)},
        };
      },
    };
  }
}

/**
 * Adds the VM service extras to `appium:optionalIntentArguments`.
 * @param caps The requested capabilities.
 * @param source Where `appium:flutter` was requested.
 * @param port The port the app serves its VM service on.
 */
export function pinAndroidVmServicePort(caps: W3CCaps, source: CapsSource, port: number): W3CCaps {
  return patchCapability(caps, source, OPTIONAL_INTENT_ARGUMENTS_CAP, (current) => {
    if (current !== undefined && typeof current !== 'string') {
      throw new errors.InvalidArgumentError(`'${OPTIONAL_INTENT_ARGUMENTS_CAP}' must be a string`);
    }
    return withVmServiceExtras(current ?? '', port);
  });
}

/** Puts the VM service extras in front of `args`, dropping earlier ones for the same flags. */
export function withVmServiceExtras(args: string, port: number): string {
  // Split into shell-like words (quoted text stays in one word) and drop only the flags that really are flags
  const words = args.match(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|\S)+/g) ?? [];
  const kept: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const [flag, name] = [words[i], words[i + 1]];
    if ((flag === '--ei' && name === 'vm-service-port') || (flag === '--ez' && name === 'disable-service-auth-codes')) {
      i += 2;
    } else {
      kept.push(flag);
    }
  }
  return ['--ei vm-service-port', String(port), '--ez disable-service-auth-codes true', ...kept].join(' ');
}

/**
 * `mobile: activateApp` for the app under test: it is started with the pinned VM service port again, which the
 * host driver's own launch leaves out. Other apps, and sessions without a pinned port, go to the host.
 */
async function activateApp(bridge: LaunchableBridge, intentArguments: string, call: ScriptCall): Promise<unknown> {
  const {next, args, session, appId} = call;
  const requested = (args[0] as {appId?: unknown} | undefined)?.appId;
  if (session.devicePort === undefined || typeof requested !== 'string' || requested !== appId) {
    return await next();
  }
  try {
    await bridge.launch(requested, withVmServiceExtras(intentArguments, session.devicePort));
  } catch (err) {
    throw toW3cError(err);
  }
  return null;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}
