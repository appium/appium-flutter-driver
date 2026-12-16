import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {AppiumHost} from './host.js';

// The plugin inside a real Appium 4 server, in front of the fake driver and a fake Dart VM service (no devices).
describe('plugin in an Appium server', () => {
  let host: AppiumHost;
  const sessions: string[] = [];

  before(async () => {
    host = await AppiumHost.start();
  });
  after(async () => {
    for (const id of sessions) {
      await host?.request('DELETE', `/session/${id}`).catch(() => {});
    }
    await host?.stop();
  });

  const open = async (extra?: Record<string, unknown>) => {
    const res = await host.createSession(extra);
    assert.ok(res.sessionId, `session not created: ${JSON.stringify(res.value)}\n${host.log}`);
    sessions.push(res.sessionId);
    return res;
  };
  const get = async (id: string, route: string) => (await host.request('GET', `/session/${id}/${route}`)).value;
  const post = async (id: string, route: string, body: unknown) =>
    await host.request('POST', `/session/${id}/${route}`, body);

  it('loads and leaves sessions without the capability alone', async () => {
    const {sessionId} = await open();
    assert.deepEqual(await get(sessionId!, 'contexts'), ['NATIVE_APP', 'PROXY']);
    assert.match(host.log, /flutter@\S+ \(ACTIVE\)/);
  });

  it('strips the capability and pins the VM service port in the launch arguments', async () => {
    const {value} = await open({'appium:flutter': true});
    // Without the plugin the driver reports `flutter: true` back
    assert.equal('flutter' in value.capabilities, false);
    assert.match(
      value.capabilities.optionalIntentArguments,
      /^--ei vm-service-port \d+ --ez disable-service-auth-codes true$/,
    );
  });

  it('accepts the capability inside `appium:options`', async () => {
    const {value} = await open({'appium:options': {flutter: {connectTimeout: 1000}}});
    assert.equal('flutter' in value.capabilities, false);
  });

  it('starts in FLUTTER and switches between the contexts', async () => {
    const {sessionId: id} = await open({'appium:flutter': true});
    assert.equal(await get(id!, 'context'), 'FLUTTER');
    assert.deepEqual(await get(id!, 'contexts'), ['NATIVE_APP', 'PROXY', 'FLUTTER']);
    assert.equal((await post(id!, 'context', {name: 'NATIVE_APP'})).status, 200);
    assert.equal(await get(id!, 'context'), 'NATIVE_APP');
    assert.equal((await post(id!, 'context', {name: 'FLUTTER'})).status, 200);
    assert.equal(await get(id!, 'context'), 'FLUTTER');
  });

  it('can start in the native context', async () => {
    const {sessionId: id} = await open({'appium:flutter': {initialContext: 'NATIVE_APP'}});
    assert.equal(await get(id!, 'context'), 'NATIVE_APP');
    assert.equal((await post(id!, 'context', {name: 'FLUTTER'})).status, 200);
    assert.equal(await get(id!, 'context'), 'FLUTTER');
  });

  it('refuses the FLUTTER context in a session that did not opt in', async () => {
    const {sessionId: id} = await open();
    const res = await post(id!, 'context', {name: 'FLUTTER'});
    assert.equal(res.value.error, 'unsupported operation');
  });

  it('fails session creation, and leaves no session behind, when the app cannot be reached', async () => {
    const before = ((await host.request('GET', '/sessions')).value as unknown[]).length;
    const res = await host.createSession({
      'appium:flutter': {vmServiceUrl: 'ws://127.0.0.1:9/ws', connectTimeout: 500},
    });
    assert.equal(res.sessionId, undefined);
    assert.match(res.value.message, /Could not connect to the Flutter app within 500 ms/);
    assert.equal(((await host.request('GET', '/sessions')).value as unknown[]).length, before);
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
