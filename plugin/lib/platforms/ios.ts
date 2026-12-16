import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';

import {
  assertKnownPlatformOptions,
  type CapsSource,
  patchCapability,
  getRequestCap,
  getResultCap,
  type W3CCaps,
} from '../capabilities.js';
import type {DeviceBridge} from '../device/bridge.js';
import {RealDeviceBridge} from '../device/real-device.js';
import {isSimulatorUdid, SimulatorBridge} from '../device/simulator.js';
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

/** What an {@link IosPlatform} needs from the plugin. */
export interface IosPlatformOptions {
  /** A free port on this host. */
  allocatePort: () => Promise<number>;
  /** Whether the UDID is a simulator's, when the host driver does not say; by default the shape of the UDID decides. */
  isSimulatorUdid?: (udid: string) => boolean;
  /** Creates the device bridge; the simulator or the real device one by default. */
  createBridge?: (spec: {udid: string; simulator: boolean; deviceSetPath?: string}) => DeviceBridge;
}

/**
 * iOS (XCUITest): simulators and real devices. The VM service port is pinned in the process arguments. A simulator
 * shares the loopback interface with the host; a real device's port is forwarded over usbmux.
 */
export class IosPlatform implements Platform {
  /** What the platform is called in messages. */
  readonly label = 'iOS';

  /** @param options What the platform needs from the plugin, and replacements for tests. */
  constructor(private readonly options: IosPlatformOptions) {}

  /** Whether the platform name is `ios`. */
  matches(platformName: string): boolean {
    return platformName === 'ios';
  }

  /** Takes no options of its own. */
  async plan({options}: PlatformRequest): Promise<PlatformPlan> {
    assertKnownPlatformOptions(options.platformOptions, []);
    return {
      pinVmServicePort: pinIosVmServicePort,
      attach: async ({resultCaps, requestCaps, hostDriver}: PlatformAttachment): Promise<PlatformDevice> => {
        const udid = getResultCap(resultCaps, 'udid');
        if (!udid) {
          throw new Error('The XCUITest driver did not report the UDID of the device');
        }
        // The host driver knows which one it chose; the UDID's shape is the answer when it does not say
        const real = (hostDriver as {isRealDevice?: () => unknown} | undefined)?.isRealDevice?.();
        const simulator = typeof real === 'boolean' ? !real : (this.options.isSimulatorUdid ?? isSimulatorUdid)(udid);
        const requested = getRequestCap(requestCaps, 'simulatorDevicesSetPath');
        const deviceSetPath =
          getResultCap(resultCaps, 'simulatorDevicesSetPath') ??
          (typeof requested === 'string' ? requested : undefined);
        const bridge =
          this.options.createBridge?.({udid, simulator, ...(deviceSetPath === undefined ? {} : {deviceSetPath})}) ??
          (simulator
            ? new SimulatorBridge({udid, deviceSetPath})
            : new RealDeviceBridge({udid, allocatePort: this.options.allocatePort}));
        return {bridge, appIdCap: 'bundleId', scripts: {launchApp}};
      },
    };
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
