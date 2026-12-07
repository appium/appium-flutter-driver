import assert from 'node:assert/strict';
import {it} from 'node:test';

it('loads the driver entry point as ESM', async () => {
  const {FlutterDriver} = await import('../build/lib/driver.js');

  assert.equal(typeof FlutterDriver, 'function');
});
