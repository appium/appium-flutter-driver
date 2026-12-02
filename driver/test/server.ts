import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';

export function tcpPort(server: {address(): AddressInfo | string | null}): number {
  const address = server.address();
  assert.ok(address && typeof address === 'object', 'expected a listening TCP server');
  return address.port;
}
