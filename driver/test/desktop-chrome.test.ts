import assert from 'node:assert/strict';
import {it} from 'node:test';
import {compileFunction} from 'node:vm';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';

import {scrollUntilTapable} from '../build/lib/commands/execute/scroll.js';
import {FlutterDriver} from '../build/lib/driver.js';
import {DesktopChromium} from '../build/lib/sessions/desktop-chromium.js';

it('applies the server checksum policy to the desktop browser driver', async (t) => {
  const allowUnverified: boolean[] = [];
  t.mock.method(Chromedriver.prototype, 'start', async function (this: Chromedriver) {
    allowUnverified.push(this.allowUnverifiedExecutable);
    return {browserVersion: 'test'};
  });
  t.mock.method(Chromedriver.prototype, 'stop', async () => {});
  const alwaysMatch = {platformName: 'Mac', browserName: 'chrome', 'appium:automationName': 'Flutter'};
  const feature = 'flutter:chromedriver_allow_any_executable';
  for (const [allow, deny] of [
    [[], []],
    [[feature], []],
    [[feature], [feature]],
  ]) {
    const driver = new FlutterDriver({}, false);
    driver.allowInsecure = allow;
    driver.denyInsecure = deny;
    try {
      await driver.createSession({alwaysMatch, firstMatch: [{}]});
    } finally {
      await driver.deleteSession();
    }
  }
  assert.deepEqual(allowUnverified, [false, true, false]);
});

it('keeps a late Flutter web reply separate from the next command', async (t) => {
  const received: Record<string, string>[] = [];
  const page = {
    $flutterDriverResult: null as string | null,
    $flutterDriver(payload: string) {
      const command = JSON.parse(payload);
      received.push(command);
      if (command.command === 'get_text') {
        this.$flutterDriverResult = JSON.stringify({isError: false, response: {text: 'current'}});
      }
    },
  };
  t.mock.method(Chromedriver.prototype, 'sendCommand', async (_url, _method, {script, args}) =>
    compileFunction(script, [], {contextExtensions: [{window: page}]})(...args),
  );

  const browser = new DesktopChromium();
  const finder = {finderType: 'ByText', text: 'a "quoted" label'};
  await assert.rejects(browser.execute({command: 'waitFor', ...finder, timeout: 0}), /timed out/);
  await assert.rejects(browser.execute({command: 'tap', ...finder}), /previous Flutter command is pending/);
  assert.deepEqual(received, [{command: 'waitFor', ...finder, timeout: '0'}]);

  page.$flutterDriverResult = JSON.stringify({isError: false, response: {text: 'stale'}});
  assert.deepEqual(await browser.execute({command: 'get_text', ...finder}), {
    isError: false,
    response: {text: 'current'},
  });
});

it('uses the active origin clipboard permission and preserves base64 plaintext', async (t) => {
  let permission = 'granted';
  let text = '';
  const permissions: string[] = [];
  const navigator = {
    permissions: {
      async query({name}: {name: string}) {
        permissions.push(name);
        return {state: permission};
      },
    },
    clipboard: {
      async readText() {
        return text;
      },
      async writeText(value: string) {
        text = value;
      },
    },
  };
  t.mock.method(Chromedriver.prototype, 'sendCommand', async (_url, _method, {script, args}) =>
    compileFunction(script, [], {contextExtensions: [{navigator}]})(...args),
  );
  const chrome = new DesktopChromium();
  const encoded = Buffer.from('改行\n"quoted"').toString('base64');
  await chrome.clipboard('plaintext', encoded);
  assert.equal(await chrome.clipboard('plaintext'), encoded);
  assert.deepEqual(permissions, ['clipboard-write', 'clipboard-read']);
  for (const invalid of ['!!!', 'Y===', '/w==', '   ']) {
    await assert.rejects(chrome.clipboard('plaintext', invalid), errors.InvalidArgumentError);
    assert.equal(Buffer.from(text).toString('base64'), encoded);
  }
  permission = 'prompt';
  await assert.rejects(chrome.clipboard('plaintext', ''), /clipboard-write permission/);
  assert.equal(Buffer.from(text).toString('base64'), encoded);
  await assert.rejects(chrome.clipboard('image'), /plaintext only/);
});

it('clamps an offscreen drag and continues the pending wait after a rejected gesture', async (t) => {
  const page = {
    innerWidth: 100,
    innerHeight: 80,
    $flutterDriverResult: null as string | null,
    $flutterDriver(payload: string) {
      const command = JSON.parse(payload);
      if (command.command === 'get_health') {
        this.$flutterDriverResult = JSON.stringify({isError: false, response: {status: 'ok'}});
      } else {
        assert.equal(command.command, 'waitForTappable');
        assert.equal(command.timeout, undefined);
      }
    },
  };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let attempts = 0;
  let releases = 0;
  t.mock.method(Chromedriver.prototype, 'sendCommand', async (url, method, body) => {
    if (url === '/execute/sync') {
      return compileFunction(body.script, [], {contextExtensions: [{window: page}]})(...body.args);
    }
    assert.equal(url, '/actions');
    if (method === 'DELETE') {
      releases++;
      return;
    }
    const moves = body.actions[0].actions.filter((a: {type: string}) => a.type === 'pointerMove');
    assert.deepEqual([moves[0].x, moves[0].y], [0, 79]);
    assert.deepEqual([moves.at(-1).x, moves.at(-1).y], [99, 0]);
    if (++attempts === 1) {
      now += 11_000;
      throw new Error('move target out of bounds');
    }
    page.$flutterDriverResult = JSON.stringify({isError: false, response: {}});
  });
  const browser = new DesktopChromium();
  const self = {
    desktopChromium: browser,
    executeElementCommand: async (cmd: string) => (cmd === 'get_offset' ? {dx: -10, dy: 100} : {}),
  } as FlutterDriver;
  const item = Buffer.from(JSON.stringify({finderType: 'ByText', text: 'Item 35'})).toString('base64');
  const opts = {item, alignment: 0, dxScroll: 150, dyScroll: -150, durationMilliseconds: 100};
  await scrollUntilTapable(self, item, opts);
  assert.equal(attempts, 2);
  assert.equal(releases, 1);
  assert.equal((await browser.execute({command: 'get_health'})).response.status, 'ok');

  t.mock.method(browser, 'execute', async () => ({isError: true, response: {reason: 'missing target'}}));
  await assert.rejects(scrollUntilTapable(self, item, opts), /"reason":"missing target"/);
});

it('skips gestures longer than the remaining finder wait', async (t) => {
  const browser = new DesktopChromium();
  t.mock.method(browser, 'viewportSize', async () => [400, 300]);
  const perform = t.mock.method(browser, 'performActions', async () => {});
  t.mock.method(browser, 'execute', async (_command, whilePending) => {
    await whilePending(350);
    return {isError: true, response: 'target missing'};
  });
  const self = {
    desktopChromium: browser,
    executeElementCommand: async () => ({dx: 100, dy: 100}),
  } as unknown as FlutterDriver;
  const item = Buffer.from(JSON.stringify({finderType: 'ByText', text: 'absent'})).toString('base64');
  await assert.rejects(
    scrollUntilTapable(self, item, {
      item,
      alignment: 0,
      dxScroll: 0,
      dyScroll: -120,
      durationMilliseconds: 3000,
      waitTimeoutMilliseconds: 350,
    }),
    /target missing/,
  );
  assert.equal(perform.mock.callCount(), 0);
});
