import assert from 'node:assert/strict';
import {afterEach, describe, it, mock} from 'node:test';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';

import {DesktopChromiumPlatform} from '../lib/platforms/desktop-chromium.js';
import {NativeDesktopPlatform} from '../lib/platforms/native-desktop.js';
import type {VmTransport} from '../lib/vm/vm-transport.js';
import {FakeVmService, noopLog, tcpPort} from './server.js';

const host = (features: string[] = []) => ({log: noopLog, isFeatureEnabled: (name: string) => features.includes(name)});

afterEach(() => mock.restoreAll());

describe('DesktopChromiumPlatform', () => {
  const start = (caps: Record<string, unknown>) => new DesktopChromiumPlatform().start(host() as never, caps);

  it('requires Chrome, or Edge on Windows', async () => {
    for (const caps of [
      {platformName: 'Linux'},
      {platformName: 'Mac', browserName: 'firefox'},
      {platformName: 'Mac', browserName: 'MicrosoftEdge'},
    ]) {
      await assert.rejects(start(caps), errors.SessionNotCreatedError);
    }
  });

  it('starts Edge on Windows and reports the browser version', async (t) => {
    const previous = process.env.MSEDGEDRIVER_EXECUTABLE;
    process.env.MSEDGEDRIVER_EXECUTABLE = '/path/to/msedgedriver';
    t.after(() => {
      if (previous === undefined) {
        delete process.env.MSEDGEDRIVER_EXECUTABLE;
      } else {
        process.env.MSEDGEDRIVER_EXECUTABLE = previous;
      }
    });
    const started: unknown[] = [];
    t.mock.method(Chromedriver.prototype, 'start', async (caps: unknown) => {
      started.push(caps);
      return {browserVersion: '1.2.3'};
    });

    const {session, resultCaps} = await start({platformName: 'Windows', browserName: 'MicrosoftEdge'});

    assert.equal((started[0] as {browserName: string}).browserName, 'MicrosoftEdge');
    assert.deepEqual(resultCaps, {browserVersion: '1.2.3'});
    assert.equal(session.transport.vm, null);
    assert.equal(session.native, null);
  });

  it('stops the browser driver when it fails to start', async (t) => {
    t.mock.method(Chromedriver.prototype, 'start', async () => {
      throw new Error('no browser');
    });
    const stop = t.mock.method(Chromedriver.prototype, 'stop', async () => {});

    await assert.rejects(start({platformName: 'Mac', browserName: 'chrome'}), /no browser/);

    assert.equal(stop.mock.callCount(), 1);
  });

  it('has no Dart VM Service connection to reconnect', async (t) => {
    t.mock.method(Chromedriver.prototype, 'start', async () => ({browserVersion: 'x'}));
    const {session} = await start({platformName: 'Mac', browserName: 'chrome'});
    await assert.rejects(session.connect(), errors.UnsupportedOperationError);
  });
});

describe('NativeDesktopPlatform', () => {
  const start = (caps: Record<string, unknown>) => new NativeDesktopPlatform().start(host() as never, caps);

  it('requires a ws:// or wss:// VM service URL', async () => {
    for (const observatoryWsUri of [undefined, 'not a url', 'http://127.0.0.1:8283/ws']) {
      await assert.rejects(start({platformName: 'Mac', observatoryWsUri}), errors.SessionNotCreatedError);
    }
  });

  it('fails the session when the VM service cannot be reached', async () => {
    await assert.rejects(
      start({platformName: 'Mac', observatoryWsUri: 'ws://127.0.0.1:1/ws'}),
      (e: Error) => e instanceof errors.SessionNotCreatedError && /Cannot connect/.test(e.message),
    );
  });

  it('connects, and disposes the socket when it stops', async () => {
    const server = new FakeVmService({host: '127.0.0.1', port: 0});
    await new Promise<void>((resolve) => server.on('listening', resolve));
    server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}));
    server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));
    const url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;
    try {
      const {session} = await start({platformName: 'Mac', observatoryWsUri: url});
      const socket = (session.transport as VmTransport).socket;
      assert.equal(socket?.isolateId, 'isolates/1');
      assert.equal(session.vmServiceUrl, url);
      assert.equal(session.native, null);
      assert.ok(socket?.isConnected);

      await session.stop();

      assert.equal(socket?.isConnected, false);
    } finally {
      for (const client of server.wss.clients) {
        client.terminate();
      }
      await server.close();
    }
  });
});
