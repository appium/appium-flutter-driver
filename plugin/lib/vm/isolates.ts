import {DriverExtensionNotFoundError, VmRpcError} from '../errors.js';
import type {VmClient} from './client.js';

/** The driver extension's service name. */
export const DRIVER_EXTENSION = 'ext.flutter.driver';

/** An isolate as `getVM` lists it. */
export interface IsolateRef {
  id: string;
  name?: string;
  isolateGroupId?: string;
}

/** What the plugin reads from `getVM`. */
export interface VmInfo {
  pid?: number;
  isolates?: IsolateRef[];
}

/** Dart VM object ids carry the `isolates/` prefix; some tools pass the bare number. */
export function normalizeIsolateId(id: string | number): string {
  return /^\d+$/.test(String(id)) ? `isolates/${id}` : String(id);
}

/**
 * Reads the VM's description (`getVM`).
 * @param timeoutMs Deadline for the reply; the client's default when absent.
 */
export async function getVm(client: VmClient, timeoutMs?: number): Promise<VmInfo> {
  return await client.call<VmInfo>('getVM', {}, timeoutMs);
}

/**
 * Whether the isolate serves the Flutter driver extension.
 * @param isolateId The isolate to ask.
 * @param timeoutMs Deadline for the reply; the client's default when absent.
 */
export async function hasDriverExtension(client: VmClient, isolateId: string, timeoutMs?: number): Promise<boolean> {
  const isolate = await client.call<{extensionRPCs?: string[] | null}>('getIsolate', {isolateId}, timeoutMs);
  return Array.isArray(isolate?.extensionRPCs) && isolate.extensionRPCs.includes(DRIVER_EXTENSION);
}

/** How {@link selectDriverIsolate} chooses. */
export interface SelectIsolateOptions {
  /** Required isolate: it is used if it has the extension, or the selection fails. */
  required?: string | number;
  /** Isolate to keep using across a reconnect; falls back to any isolate when it is gone or lacks the extension. */
  preferred?: string | number;
  /** Time (ms since the epoch) by which the whole selection must be done. */
  deadline?: number;
  /** The VM's description, if the caller read it just now; saves another `getVM`. */
  vm?: VmInfo;
}

/**
 * Picks the isolate that serves the Flutter driver extension.
 * @param client The connection to the VM service.
 * @param options Which isolate to prefer or require, and by when to be done.
 * @returns The id of the chosen isolate.
 * @throws DriverExtensionNotFoundError when no suitable isolate has the extension.
 */
export async function selectDriverIsolate(client: VmClient, options: SelectIsolateOptions = {}): Promise<string> {
  const {required, preferred, deadline, vm} = options;
  const timeout = () => (deadline === undefined ? undefined : Math.max(deadline - Date.now(), 1));
  if (required !== undefined) {
    const id = normalizeIsolateId(required);
    if (!(await hasDriverExtension(client, id, timeout()))) {
      throw new DriverExtensionNotFoundError(id);
    }
    return id;
  }
  const isolates = (vm ?? (await getVm(client, timeout()))).isolates;
  if (!Array.isArray(isolates)) {
    throw new DriverExtensionNotFoundError();
  }
  const ordered =
    preferred === undefined
      ? isolates
      : [
          ...isolates.filter((i) => normalizeIsolateId(i.id) === normalizeIsolateId(preferred)),
          ...isolates.filter((i) => normalizeIsolateId(i.id) !== normalizeIsolateId(preferred)),
        ];
  for (const isolate of ordered) {
    try {
      if (await hasDriverExtension(client, isolate.id, timeout())) {
        return isolate.id;
      }
    } catch (err) {
      // An isolate that is starting or exiting answers with an error; connection failures still propagate
      if (!(err instanceof VmRpcError)) {
        throw err;
      }
    }
  }
  throw new DriverExtensionNotFoundError();
}
