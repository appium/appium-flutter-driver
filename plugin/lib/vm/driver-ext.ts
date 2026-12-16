import {DriverCommandError, DriverCommandTimeoutError} from '../errors.js';
import type {VmClient} from './client.js';
import {DRIVER_EXTENSION} from './isolates.js';

/** A request to the Flutter driver extension: the command plus its (finder) arguments. */
export interface DriverRequest {
  command: string;
  [key: string]: unknown;
}

/** The extension's reply envelope. */
export interface DriverReply {
  isError: boolean;
  response: any;
}

/**
 * Sends a command to the Flutter driver extension and returns its `response`.
 * @param timeoutMs Deadline for the VM reply; the default of the client applies when absent.
 */
export async function sendDriverCommand(
  client: VmClient,
  isolateId: string,
  request: DriverRequest,
  timeoutMs?: number,
): Promise<any> {
  const reply = await client.call<DriverReply | null>(DRIVER_EXTENSION, {...request, isolateId}, timeoutMs);
  if (!reply) {
    throw new DriverCommandError(request.command, 'no reply');
  }
  if (reply.isError) {
    // The driver reports its own wait timeouts as a plain message with a command-specific prefix
    if (
      typeof reply.response === 'string' &&
      reply.response.startsWith(`Timeout while executing ${request.command}:`)
    ) {
      throw new DriverCommandTimeoutError(request.command, reply.response);
    }
    throw new DriverCommandError(request.command, reply.response);
  }
  return reply.response;
}
