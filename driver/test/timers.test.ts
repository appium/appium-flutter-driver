import assert from 'node:assert/strict';
import {it} from 'node:test';

import {withTimeout} from '../lib/util/index.js';

it('clears the timer on success, rejection and synchronous failure', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const expired = t.mock.fn(() => new Error('expired'));
  const failure = new Error('failed');
  assert.equal(await withTimeout(async () => 42, 10, expired), 42);
  await assert.rejects(
    withTimeout(() => Promise.reject(failure), 10, expired),
    failure,
  );
  await assert.rejects(
    withTimeout(
      () => {
        throw failure;
      },
      10,
      expired,
    ),
    failure,
  );
  t.mock.timers.tick(10);
  assert.equal(expired.mock.callCount(), 0);
});

it('rejects at the deadline with the caller’s error and tolerates a late failure', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const pending = Promise.withResolvers<void>();
  const error = new Error('expired');
  const expired = t.mock.fn(() => error);
  const result = withTimeout(() => pending.promise, 10, expired);
  t.mock.timers.tick(9);
  assert.equal(expired.mock.callCount(), 0);
  t.mock.timers.tick(1);
  await assert.rejects(result, (err) => err === error);
  pending.reject(new Error('late failure'));
});
