import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';

export function tcpPort(server: {address(): AddressInfo | string | null}): number {
  const address = server.address();
  assert.ok(address && typeof address === 'object', 'expected a listening TCP server');
  return address.port;
}

/** Like the Appium logger: `errorWithException` logs and returns the error for the caller to throw. */
export const noopLog = {
  info() {},
  debug() {},
  warn() {},
  error() {},
  errorWithException: (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
};
