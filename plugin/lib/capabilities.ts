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

/** Result of {@link extractFlutterCaps}. */
export interface FlutterCapsExtraction {
  /** Present only when the `appium:flutter` capability was requested. */
  options?: FlutterOptions;
  /** Copy of the input without `appium:flutter` (and with `appium:options` promoted where needed). */
  caps: W3CCaps;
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
  let source: number | 'alwaysMatch' | undefined;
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
  return {options, caps: caps as W3CCaps};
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
