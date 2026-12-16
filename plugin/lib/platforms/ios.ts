import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';

import {
  assertKnownPlatformOptions,
  type CapsSource,
  patchCapability,
  getGuaranteedCap,
  getResultCap,
  type W3CCaps,
} from '../capabilities.js';
import {FLUTTER_CAP} from '../constants.js';
import type {DeviceBridge} from '../device/bridge.js';
import {isSimulator, SimulatorBridge} from '../device/simulator.js';
import type {
  Platform,
  PlatformAttachment,
  PlatformDevice,
  PlatformPlan,
  PlatformRequest,
  ScriptCall,
} from './platform.js';

const PROCESS_ARGUMENTS_CAP = 'appium:processArguments';
const VM_SERVICE_PORT_FLAG = '--vm-service-port';
const DISABLE_SERVICE_AUTH_CODES_FLAG = '--disable-service-auth-codes';

/** What an {@link IosPlatform} can be given instead of its defaults. */
export interface IosPlatformOptions {
  /** Whether the UDID belongs to a simulator of this host. */
  isSimulator?: (udid: string) => Promise<boolean>;
  /** Creates the device bridge for the simulator with this UDID. */
  createBridge?: (spec: {udid: string}) => DeviceBridge;
}

/** iOS simulators (XCUITest): the VM service port is pinned in the process arguments; the loopback is shared. */
export class IosPlatform implements Platform {
  /** What the platform is called in messages. */
  readonly label = 'iOS';

  /** @param options Replacements for the simulator check and the device bridge, for tests. */
  constructor(private readonly options: IosPlatformOptions = {}) {}

  /** Whether the platform name is `ios`. */
  matches(platformName: string): boolean {
    return platformName === 'ios';
  }

  /**
   * Takes no options of its own. A device that every candidate of the request names (`appium:udid`) is checked now, so a real device is
   * refused before the host driver spends time on it; otherwise the check follows the session creation.
   */
  async plan({caps, options}: PlatformRequest): Promise<PlatformPlan> {
    assertKnownPlatformOptions(options.platformOptions, []);
    const requested = getGuaranteedCap(caps, 'udid');
    if (typeof requested === 'string' && requested !== '') {
      await this.assertSimulator(requested).catch((err: Error) => {
        throw new errors.SessionNotCreatedError(err.message);
      });
    }
    return {
      pinVmServicePort: pinIosVmServicePort,
      attach: async ({resultCaps}: PlatformAttachment): Promise<PlatformDevice> => {
        const udid = getResultCap(resultCaps, 'udid');
        if (!udid) {
          throw new Error('The XCUITest driver did not report the UDID of the device');
        }
        await this.assertSimulator(udid);
        return {
          bridge: this.options.createBridge?.({udid}) ?? new SimulatorBridge({udid}),
          appIdCap: 'bundleId',
          scripts: {launchApp},
        };
      },
    };
  }

  private async assertSimulator(udid: string): Promise<void> {
    if (!(await (this.options.isSimulator ?? isSimulator)(udid))) {
      throw new Error(`'${FLUTTER_CAP}' supports iOS simulators only for now (device ${udid})`);
    }
  }
}

/**
 * Adds the VM service flags to the `args` of `appium:processArguments`, keeping the other arguments and the environment.
 * @param caps The requested capabilities.
 * @param source Where `appium:flutter` was requested.
 * @param port The port the app serves its VM service on.
 */
export function pinIosVmServicePort(caps: W3CCaps, source: CapsSource, port: number): W3CCaps {
  return patchCapability(caps, source, PROCESS_ARGUMENTS_CAP, (current) => {
    if (current !== undefined && !util.isPlainObject(current)) {
      throw new errors.InvalidArgumentError(`'${PROCESS_ARGUMENTS_CAP}' must be an object`);
    }
    if (current?.args !== undefined && !Array.isArray(current.args)) {
      throw new errors.InvalidArgumentError(`'${PROCESS_ARGUMENTS_CAP}.args' must be an array`);
    }
    return {...current, args: withVmServiceFlags(current?.args ?? [], port)};
  });
}

/**
 * The launch arguments with the VM service flags first (the engine stops reading flags at the first argument that
 * is not one), dropping earlier ones for the same flags.
 */
export function withVmServiceFlags(args: unknown[], port: number): unknown[] {
  const kept = args.filter(
    (arg) =>
      typeof arg !== 'string' ||
      !(arg.startsWith(`${VM_SERVICE_PORT_FLAG}=`) || arg === DISABLE_SERVICE_AUTH_CODES_FLAG),
  );
  return [`${VM_SERVICE_PORT_FLAG}=${port}`, DISABLE_SERVICE_AUTH_CODES_FLAG, ...kept];
}

/**
 * `mobile: launchApp` for the app under test: the pinned VM service flags are added to its launch `arguments`,
 * which replace the ones the session started with. The host driver does the launch in every case.
 */
async function launchApp({next, args, session, appId, log}: ScriptCall): Promise<unknown> {
  const port = session.devicePort;
  const options = args[0];
  if (port !== undefined && util.isPlainObject(options) && options.bundleId === appId) {
    const launchArgs = options.arguments;
    if (launchArgs === undefined || Array.isArray(launchArgs)) {
      // The host receives these very objects
      options.arguments = withVmServiceFlags(launchArgs ?? [], port);
    } else {
      log.warn("'arguments' of 'mobile: launchApp' is not an array: the VM service port is not pinned for this launch");
    }
  }
  return await next();
}
