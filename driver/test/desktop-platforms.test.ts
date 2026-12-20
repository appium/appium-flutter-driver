import assert from 'node:assert/strict';
import {once} from 'node:events';
import {afterEach, describe, it, mock} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';

import {FlutterDriver} from '../lib/driver.js';
import {DesktopChromiumPlatform} from '../lib/platforms/desktop-chromium.js';
import {NativeDesktopPlatform} from '../lib/platforms/native-desktop.js';
import {reConnectFlutterDriver} from '../lib/sessions/session.js';
import type {VmTransport} from '../lib/vm/vm-transport.js';
import {asHost, FakeVmService, noopLog, tcpPort} from './server.js';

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

  it('keeps the VM URL if a replacement fails during automatic recovery', {timeout: 6000}, async (t) => {
    const server = new FakeVmService({host: '127.0.0.1', port: 0});
    await once(server, 'listening');
    const vm = {isolates: [{name: 'main', id: 'isolates/1'}]};
    server.register('getVM', () => vm);
    server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));
    const url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;
    const caps = {platformName: 'Mac', observatoryWsUri: url};
    const {session} = await start(caps);
    t.after(async () => {
      await session.stop();
      await server.close();
    });
    const driver = Object.assign(new FlutterDriver({}, false), {
      _platformSession: session,
      _connectedVmServiceUrl: url,
    });
    const socket = (session.transport as VmTransport).socket!;
    const closed = once(socket, 'close');
    const recovered = once(socket, 'open');
    for (const peer of server.wss.clients) {
      peer.terminate();
    }
    await closed;
    // Fail just the explicit replacement, then allow the original socket to recover.
    server.register('getVM', (_, peer) => {
      server.register('getVM', () => vm);
      peer.terminate();
      return vm;
    });
    await assert.rejects(reConnectFlutterDriver.call(asHost(driver), caps), /Cannot connect/);
    await recovered;
    assert.deepEqual(await session.transport.vm!.getVM(), vm);
    assert.equal(await driver.execute('flutter:getVMServiceUrl', []), url);
  });

  it('expires the VM URL only after the last automatic retry fails', {timeout: 12000}, async (t) => {
    const server = new FakeVmService({host: '127.0.0.1', port: 0});
    await once(server, 'listening');
    server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}));
    server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}));
    const url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;
    const caps = {platformName: 'Mac', observatoryWsUri: url};
    const {session} = await start(caps);
    t.after(async () => {
      await session.stop();
      await server.close();
    });
    const driver = Object.assign(new FlutterDriver({}, false), {
      _platformSession: session,
      _connectedVmServiceUrl: url,
    });
    const socket = (session.transport as VmTransport).socket!;
    const closed = once(socket, 'close');
    for (const peer of server.wss.clients) {
      peer.terminate();
    }
    await closed;
    server.register('getVM', (_, peer) => {
      peer.terminate();
      return {};
    });
    await assert.rejects(reConnectFlutterDriver.call(asHost(driver), caps), /Cannot connect/);
    for (let attempt = 0; attempt < 5; attempt++) {
      await once(server, 'connection');
      assert.equal(await driver.execute('flutter:getVMServiceUrl', []), url);
    }
    const deadline = Date.now() + 2000;
    while (!socket.isTerminal && Date.now() < deadline) {
      await delay(10);
    }
    assert.equal(await driver.execute('flutter:getVMServiceUrl', []), null);
    assert.equal(driver._connectedVmServiceUrl, null);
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
