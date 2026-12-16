import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';

import {FlutterPlugin} from '../../lib/plugin.js';

describe('FlutterPlugin', () => {
  let plugin: FlutterPlugin;
  let seen: any[];
  const driver: any = {};
  const ok = () => ({protocol: 'W3C', value: ['sid', {}, 'W3C']});
  // Mimics Appium: next() runs the driver's createSession with the same (possibly patched in place) caps object
  const create = (caps: any, result: () => unknown = ok) =>
    plugin.createSession(async () => (seen.push(structuredClone(caps)), result()), driver, caps);

  beforeEach(() => {
    plugin = new FlutterPlugin('flutter');
    seen = [];
  });

  it('is transparent without the capability', async () => {
    const caps = {alwaysMatch: {platformName: 'Android'}};
    assert.equal(await plugin.createSession(async () => 'native', driver, caps as any), 'native');
    assert.equal(plugin._options, undefined);
    assert.deepEqual(caps, {alwaysMatch: {platformName: 'Android'}});
  });

  it('strips the capability before the host driver sees the caps', async () => {
    await create({alwaysMatch: {platformName: 'Android', 'appium:flutter': true}});
    assert.deepEqual(seen, [{alwaysMatch: {platformName: 'Android'}}]);
    assert.equal(plugin._options?.initialContext, 'FLUTTER');
  });

  it('rejects invalid options without calling the driver', async () => {
    await assert.rejects(create({alwaysMatch: {'appium:flutter': {nope: 1}}}), /Unknown 'appium:flutter'/);
    assert.deepEqual(seen, []);
  });

  it('does not keep the session when the driver fails', async () => {
    const failure = {error: new Error('no device')};
    assert.equal(await create({alwaysMatch: {'appium:flutter': true}}, () => failure), failure);
    assert.equal(plugin._options, undefined);
  });

  it('forgets the session even when the driver fails to delete it', async () => {
    await create({alwaysMatch: {'appium:flutter': true}});
    await assert.rejects(
      plugin.deleteSession(async () => {
        throw new Error('delete failed');
      }),
      /delete failed/,
    );
    assert.equal(plugin._options, undefined);
  });

  it('forgets the session on delete and on unexpected shutdown', async () => {
    await create({alwaysMatch: {'appium:flutter': true}});
    assert.equal(await plugin.deleteSession(async () => 'deleted'), 'deleted');
    assert.equal(plugin._options, undefined);
    await create({alwaysMatch: {'appium:flutter': true}});
    await plugin.onUnexpectedShutdown();
    assert.equal(plugin._options, undefined);
  });
});
