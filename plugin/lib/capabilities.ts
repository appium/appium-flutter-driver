import type {Constraints, W3CCapabilities} from '@appium/types';
import {errors, promoteAppiumOptionsForObject} from 'appium/driver.js';
import {util} from 'appium/support.js';

import {DEFAULT_CONNECT_TIMEOUT_MS, FLUTTER_CAP, FLUTTER_CONTEXT, NATIVE_CONTEXT} from './constants.js';

const KNOWN_OPTION_KEYS = [
  'adbPort',
  'appId',
  'connectTimeout',
  'initialContext',
  'isolateId',
  'remoteAdbHost',
  'vmServicePort',
  'vmServiceUrl',
];
const VM_SERVICE_URL_PROTOCOLS = ['ws:', 'wss:', 'http:', 'https:'];

/** Validated `appium:flutter` value with the defaults applied. */
export interface FlutterOptions {
  /** ms for discovery, connect and isolate selection together. */
  connectTimeout: number;
  /** Context the session starts in. */
  initialContext: typeof FLUTTER_CONTEXT | typeof NATIVE_CONTEXT;
  /** VM service port to pin; a free port is chosen per session when absent. */
  vmServicePort?: number;
  /** Attach to a running VM service instead of pinning a port. */
  vmServiceUrl?: string;
  /** Isolate to use; by default the one that has `ext.flutter.driver`. */
  isolateId?: string;
  /** Package or bundle id of the app; by default the host driver's. */
  appId?: string;
  /** adb server port (Android). */
  adbPort?: number;
  /** adb server host (Android). */
  remoteAdbHost?: string;
}

type CapsRecord = Record<string, any>;

/** W3C capabilities as `createSession` receives them. */
export type W3CCaps = W3CCapabilities<Constraints>;

/** Entries are inspected by arbitrary `appium:*` keys, which the typed capability maps do not model. */
type LooseW3CCaps = {alwaysMatch?: CapsRecord; firstMatch?: CapsRecord[]};

/** Entry that carried `appium:flutter`: `'alwaysMatch'` or an index into `firstMatch`. */
type CapsSource = 'alwaysMatch' | number;

/** Result of {@link extractFlutterCaps}. */
interface FlutterCapsExtraction {
  /** Present only when the `appium:flutter` capability was requested. */
  options?: FlutterOptions;
  /** Copy of the input without `appium:flutter` (and with `appium:options` promoted where needed). */
  caps: W3CCaps;
  /** Where the capability was; present together with `options`. */
  source?: CapsSource;
}

/** Validates the value of `appium:flutter` (`true` or an object) and applies defaults. */
export function parseFlutterOptions(raw: unknown): FlutterOptions {
  if (raw === true) {
    return {connectTimeout: DEFAULT_CONNECT_TIMEOUT_MS, initialContext: FLUTTER_CONTEXT};
  }
  if (!util.isPlainObject(raw)) {
    throw new errors.InvalidArgumentError(`'${FLUTTER_CAP}' must be true or an object`);
  }
  const unknownKeys = Object.keys(raw).filter((k) => !KNOWN_OPTION_KEYS.includes(k));
  if (unknownKeys.length > 0) {
    throw new errors.InvalidArgumentError(
      `Unknown '${FLUTTER_CAP}' option(s): ${unknownKeys.join(', ')}. Known options: ${KNOWN_OPTION_KEYS.join(', ')}`,
    );
  }
  const {
    connectTimeout = DEFAULT_CONNECT_TIMEOUT_MS,
    initialContext = FLUTTER_CONTEXT,
    vmServicePort,
    vmServiceUrl,
    isolateId,
    appId,
    adbPort,
    remoteAdbHost,
  } = raw;
  assertInteger('connectTimeout', connectTimeout, 1);
  if (initialContext !== FLUTTER_CONTEXT && initialContext !== NATIVE_CONTEXT) {
    throw new errors.InvalidArgumentError(
      `'${FLUTTER_CAP}.initialContext' must be ${FLUTTER_CONTEXT} or ${NATIVE_CONTEXT}`,
    );
  }
  if (vmServicePort !== undefined) {
    assertInteger('vmServicePort', vmServicePort, 1, 65535);
  }
  if (adbPort !== undefined) {
    assertInteger('adbPort', adbPort, 1, 65535);
  }
  if (vmServiceUrl !== undefined) {
    assertVmServiceUrl(vmServiceUrl);
    if (vmServicePort !== undefined) {
      throw new errors.InvalidArgumentError(
        `'${FLUTTER_CAP}.vmServiceUrl' and '${FLUTTER_CAP}.vmServicePort' cannot be combined`,
      );
    }
  }
  if (isolateId !== undefined) {
    assertNonEmptyString('isolateId', isolateId);
  }
  if (appId !== undefined) {
    assertNonEmptyString('appId', appId);
  }
  if (remoteAdbHost !== undefined) {
    assertNonEmptyString('remoteAdbHost', remoteAdbHost);
  }
  return {
    connectTimeout,
    initialContext,
    ...(vmServicePort === undefined ? {} : {vmServicePort}),
    ...(vmServiceUrl === undefined ? {} : {vmServiceUrl}),
    ...(isolateId === undefined ? {} : {isolateId}),
    ...(appId === undefined ? {} : {appId}),
    ...(adbPort === undefined ? {} : {adbPort}),
    ...(remoteAdbHost === undefined ? {} : {remoteAdbHost}),
  };
}

/**
 * Finds `appium:flutter` in `alwaysMatch` / `firstMatch` (also inside `appium:options`) and strips it,
 * so the host driver does not warn about an unrecognized capability.
 */
export function extractFlutterCaps(w3c: W3CCaps): FlutterCapsExtraction {
  if (!util.isPlainObject(w3c)) {
    return {caps: w3c};
  }
  const caps = structuredClone(w3c) as LooseW3CCaps;
  const entries: [number | 'alwaysMatch', CapsRecord][] = [];
  if (util.isPlainObject(caps.alwaysMatch)) {
    caps.alwaysMatch = promoteAppiumOptionsForObject(caps.alwaysMatch);
    entries.push(['alwaysMatch', caps.alwaysMatch]);
  }
  if (Array.isArray(caps.firstMatch)) {
    caps.firstMatch = caps.firstMatch.map((e: CapsRecord) =>
      util.isPlainObject(e) ? promoteAppiumOptionsForObject(e) : e,
    );
    caps.firstMatch.forEach((e: CapsRecord, i: number) => util.isPlainObject(e) && entries.push([i, e]));
  }

  let options: FlutterOptions | undefined;
  let source: CapsSource | undefined;
  for (const [entrySource, entry] of entries) {
    if (!(FLUTTER_CAP in entry)) {
      continue;
    }
    if (options !== undefined) {
      throw new errors.InvalidArgumentError(`'${FLUTTER_CAP}' must be set only once`);
    }
    options = parseFlutterOptions(entry[FLUTTER_CAP]);
    source = entrySource;
    delete entry[FLUTTER_CAP];
  }
  if (typeof source === 'number' && (caps.firstMatch?.length ?? 0) > 1) {
    // The driver picks one firstMatch entry; only alwaysMatch is guaranteed to apply
    throw new errors.InvalidArgumentError(
      `'${FLUTTER_CAP}' must be in alwaysMatch (or the only firstMatch entry), not one of several firstMatch entries`,
    );
  }
  return {options, caps: caps as W3CCaps, source};
}

/** Lower-cased `platformName` of the capability sets; they must not name different platforms. */
export function platformOf(w3c: W3CCaps): string | undefined {
  const {alwaysMatch, firstMatch} = w3c as LooseW3CCaps;
  const names = new Set(
    [alwaysMatch, ...(firstMatch ?? [])]
      .map((c) => (util.isPlainObject(c) ? c.platformName : undefined))
      .filter((name): name is string => typeof name === 'string')
      .map((name) => name.toLowerCase()),
  );
  if (names.size > 1) {
    throw new errors.InvalidArgumentError(
      `'${FLUTTER_CAP}' needs one platform, but the capabilities name: ${[...names].join(', ')}`,
    );
  }
  return [...names][0];
}

/** Value of a request capability (`appium:<name>`) from `alwaysMatch`, else from the first `firstMatch` entry that has it. */
export function requestCap(w3c: W3CCaps, name: string): unknown {
  const {alwaysMatch, firstMatch} = w3c as LooseW3CCaps;
  for (const entry of [alwaysMatch, ...(firstMatch ?? [])]) {
    if (util.isPlainObject(entry) && `appium:${name}` in entry) {
      return entry[`appium:${name}`];
    }
  }
  return undefined;
}

const OPTIONAL_INTENT_ARGUMENTS_CAP = 'appium:optionalIntentArguments';
const PROCESS_ARGUMENTS_CAP = 'appium:processArguments';
const VM_SERVICE_PORT_FLAG = '--vm-service-port';
const DISABLE_SERVICE_AUTH_CODES_FLAG = '--disable-service-auth-codes';

/**
 * Adds the VM service extras to `appium:optionalIntentArguments` (Android).
 * @see patchCapability for where the value is set.
 */
export function pinAndroidVmServicePort(caps: W3CCaps, source: CapsSource, port: number): W3CCaps {
  return patchCapability(caps, source, OPTIONAL_INTENT_ARGUMENTS_CAP, (current) => {
    if (current !== undefined && typeof current !== 'string') {
      throw new errors.InvalidArgumentError(`'${OPTIONAL_INTENT_ARGUMENTS_CAP}' must be a string`);
    }
    return withVmServiceExtras(current ?? '', port);
  });
}

/**
 * Adds the VM service flags to the `args` of `appium:processArguments` (iOS), keeping the other arguments and
 * the environment.
 * @see patchCapability for where the value is set.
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
 * Sets a capability in the entry that carried `appium:flutter` (every `firstMatch` candidate if one has its own
 * value: Appium rejects the key in both places).
 */
function patchCapability(caps: W3CCaps, source: CapsSource, name: string, patch: (current: any) => unknown): W3CCaps {
  const result = structuredClone(caps) as LooseW3CCaps;
  const candidates = (result.firstMatch ?? []).filter((e) => util.isPlainObject(e));
  let targets: CapsRecord[];
  if (source === 'alwaysMatch') {
    if (!util.isPlainObject(result.alwaysMatch)) {
      throw new errors.InvalidArgumentError(`Cannot find the capability set that requested '${FLUTTER_CAP}'`);
    }
    targets = candidates.some((e) => name in e) ? candidates : [result.alwaysMatch];
  } else {
    const target = result.firstMatch?.[source];
    if (!util.isPlainObject(target)) {
      throw new errors.InvalidArgumentError(`Cannot find the capability set that requested '${FLUTTER_CAP}'`);
    }
    if (util.isPlainObject(result.alwaysMatch) && name in result.alwaysMatch) {
      throw new errors.InvalidArgumentError(
        `'${name}' is in alwaysMatch, so '${FLUTTER_CAP}' must be in alwaysMatch too`,
      );
    }
    targets = [target];
  }
  for (const target of targets) {
    target[name] = patch(target[name]);
  }
  return result as W3CCaps;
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

/** Reads a value from the capabilities a host driver returned, with or without the `appium:` prefix. */
export function resultCap(caps: unknown, name: string): string | undefined {
  if (!util.isPlainObject(caps)) {
    return undefined;
  }
  const value = caps[`appium:${name}`] ?? caps[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function assertVmServiceUrl(value: unknown): asserts value is string {
  let protocol: string | undefined;
  try {
    protocol = typeof value === 'string' ? new URL(value).protocol : undefined;
  } catch {
    // reported below
  }
  if (!protocol || !VM_SERVICE_URL_PROTOCOLS.includes(protocol)) {
    throw new errors.InvalidArgumentError(
      `'${FLUTTER_CAP}.vmServiceUrl' must be a ${VM_SERVICE_URL_PROTOCOLS.join(' ')} URL`,
    );
  }
}

function assertNonEmptyString(name: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new errors.InvalidArgumentError(`'${FLUTTER_CAP}.${name}' must be a non-empty string`);
  }
}

function assertInteger(name: string, value: unknown, min: number, max?: number): asserts value is number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > (max ?? Infinity)) {
    const range = max === undefined ? `>= ${min}` : `between ${min} and ${max}`;
    throw new errors.InvalidArgumentError(`'${FLUTTER_CAP}.${name}' must be an integer ${range}`);
  }
}
