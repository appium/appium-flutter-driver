import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {AppiumHost} from './host.js';

// The plugin inside a real Appium 4 server, in front of the fake driver (no devices).
describe('plugin in an Appium server', () => {
  let host: AppiumHost;
  const sessions: string[] = [];

  before(async () => {
    host = await AppiumHost.start();
  });
  after(async () => {
    for (const id of sessions) {
      await host.request('DELETE', `/session/${id}`).catch(() => {});
    }
    await host.stop();
  });

  const open = async (extra?: Record<string, unknown>) => {
    const res = await host.createSession(extra);
    assert.ok(res.sessionId, `session not created: ${JSON.stringify(res.value)}\n${host.log}`);
    sessions.push(res.sessionId);
    return res;
  };

  it('loads and leaves sessions without the capability alone', async () => {
    const {sessionId} = await open();
    const contexts = await host.request('GET', `/session/${sessionId}/contexts`);
    assert.deepEqual(contexts.value, ['NATIVE_APP', 'PROXY']);
    assert.match(host.log, /flutter@\S+ \(ACTIVE\)/);
  });

  it('accepts and strips `appium:flutter`', async () => {
    const {value} = await open({'appium:flutter': true});
    // Without the plugin the driver reports `flutter: true` back and warns that it does not know the capability
    assert.equal('flutter' in value.capabilities, false);
    assert.match(host.log, /Plugin flutter is now handling cmd 'createSession'/);
    assert.doesNotMatch(host.log, /capabilities were not recognized/);
  });

  it('accepts the capability inside `appium:options`', async () => {
    const {value} = await open({'appium:options': {flutter: {connectTimeout: 1000}}});
    assert.equal('flutter' in value.capabilities, false);
  });

  it('rejects invalid options with `invalid argument`', async () => {
    const res = await host.createSession({'appium:flutter': {dartVmServicePort: 8283}});
    assert.equal(res.status, 400);
    assert.equal(res.value.error, 'invalid argument');
    assert.match(res.value.message, /Unknown 'appium:flutter' option/);
  });

  it('deletes the session', async () => {
    const {sessionId} = await open({'appium:flutter': true});
    const res = await host.request('DELETE', `/session/${sessionId}`);
    assert.equal(res.status, 200);
    sessions.splice(sessions.indexOf(sessionId!), 1);
  });
});
