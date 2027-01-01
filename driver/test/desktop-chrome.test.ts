import assert from 'node:assert/strict';
import {it, type TestContext} from 'node:test';
import {compileFunction} from 'node:vm';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';

import {click, getText} from '../lib/commands/element.js';
import {execute} from '../lib/commands/execute.js';
import {scrollUntilTapable} from '../lib/commands/execute/scroll.js';
import {executeElementCommand} from '../lib/commands/flutter-driver.js';
import {FlutterDriver} from '../lib/driver.js';
import {DesktopChromium} from '../lib/platforms/chromium-browser.js';
import {ChromiumTransport} from '../lib/platforms/chromium-transport.js';
import {FlutterCommandTimeoutError} from '../lib/util/index.js';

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

function createBrowserWithPage(t: TestContext, getPage: () => object) {
  t.mock.method(
    Chromedriver.prototype,
    'sendCommand',
    async (_url: string, _method: string, {script, args}: {script: string; args: unknown[]}) =>
      compileFunction(script, [], {contextExtensions: [{window: getPage()}]})(...args),
  );
  return new DesktopChromium();
}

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
  const browser = createBrowserWithPage(t, () => page);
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

it('blocks the next command when a Flutter web wrapper throws after dispatch', async (t) => {
  const received: string[] = [];
  let deliverReply: (() => void) | undefined;
  const page = {
    $flutterDriverResult: null as string | null,
    $flutterDriver(payload: string) {
      const {command} = JSON.parse(payload);
      received.push(command);
      if (command === 'waitFor') {
        deliverReply = () => {
          this.$flutterDriverResult = JSON.stringify({isError: false, response: {text: 'stale'}});
        };
        throw new Error('wrapper failed after dispatch');
      }
      assert.equal(this.$flutterDriverResult, null, 'clear the late reply before dispatch');
      this.$flutterDriverResult = JSON.stringify({isError: false, response: {text: 'current'}});
    },
  };
  const browser = createBrowserWithPage(t, () => page);
  await assert.rejects(browser.execute({command: 'waitFor'}), /wrapper failed after dispatch/);
  await assert.rejects(browser.execute({command: 'tap'}), /previous Flutter command is pending/);
  assert.deepEqual(received, ['waitFor']);

  assert.ok(deliverReply);
  deliverReply();
  assert.deepEqual(await browser.execute({command: 'get_text'}), {
    isError: false,
    response: {text: 'current'},
  });
});

it('requires a fresh document when a synchronous throw leaves no reply', async (t) => {
  let page: Record<string, unknown> = {
    $flutterDriver() {
      throw new Error('invalid driver command');
    },
  };
  const browser = createBrowserWithPage(t, () => page);
  await assert.rejects(browser.execute({command: 'bad_command'}), /invalid driver command/);
  await assert.rejects(browser.execute({command: 'get_health'}), /Reload the page/);
  await assert.rejects(browser.execute({command: 'get_health'}), /previous Flutter command is pending/);

  page = {
    $flutterDriver() {
      page.$flutterDriverResult = JSON.stringify({isError: false, response: 'ok'});
    },
  };
  assert.deepEqual(await browser.execute({command: 'get_health'}), {isError: false, response: 'ok'});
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
  t.mock.method(
    Chromedriver.prototype,
    'sendCommand',
    async (_url: string, _method: string, {script, args}: {script: string; args: unknown[]}) =>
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
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  let attempts = 0;
  let releases = 0;
  t.mock.method(
    Chromedriver.prototype,
    'sendCommand',
    async (
      url: string,
      method: string,
      body: {script: string; args: unknown[]; actions: {actions: {type: string; x: number; y: number}[]}[]},
    ) => {
      if (url === '/execute/sync') {
        return compileFunction(body.script, [], {contextExtensions: [{window: page}]})(...body.args);
      }
      assert.equal(url, '/actions');
      if (method === 'DELETE') {
        releases++;
        return;
      }
      const moves = body.actions[0].actions.filter((a) => a.type === 'pointerMove');
      assert.deepEqual([moves[0].x, moves[0].y], [0, 79]);
      assert.deepEqual([moves.at(-1)!.x, moves.at(-1)!.y], [99, 0]);
      if (++attempts === 1) {
        now += 11_000;
        throw new Error('move target out of bounds');
      }
      page.$flutterDriverResult = JSON.stringify({isError: false, response: {}});
    },
  );
  const browser = new DesktopChromium();
  const self = {
    _transport: new ChromiumTransport(browser),
    _executeElementCommand: async (cmd: string) => (cmd === 'get_offset' ? {dx: -10, dy: 100} : {}),
  } as unknown as FlutterDriver;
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
  t.mock.method(browser, 'execute', async (_command: unknown, whilePending: (ms: number) => Promise<unknown>) => {
    await whilePending(350);
    return {isError: true, response: 'target missing'};
  });
  const self = {
    _transport: new ChromiumTransport(browser),
    _executeElementCommand: async () => ({dx: 100, dy: 100}),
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

it('checkCondition propagates missing-extension timeout and returns false on condition timeout', async (t) => {
  let page: Record<string, unknown> = {};
  const driver = {
    _transport: new ChromiumTransport(createBrowserWithPage(t, () => page)),
    _executeElementCommand: executeElementCommand,
    log: {debug() {}},
  } as unknown as FlutterDriver;
  const finder = Buffer.from(JSON.stringify({finderType: 'ByValueKey', keyValueString: 'btn'})).toString('base64');

  for (const condition of ['waitFor', 'waitForAbsent', 'waitForTappable']) {
    await assert.rejects(
      execute.call(driver, 'flutter:checkCondition', [condition, finder, 0]),
      (err: unknown) => err instanceof errors.TimeoutError && /extension unavailable/.test(err.message),
    );
  }

  for (const condition of ['waitFor', 'waitForAbsent', 'waitForTappable']) {
    page = {
      $flutterDriverResult: null as string | null,
      $flutterDriver() {},
    };
    await assert.rejects(
      execute.call(driver, 'flutter:checkCondition', [condition, finder, 0]),
      (err: unknown) =>
        err instanceof errors.TimeoutError &&
        !(err instanceof FlutterCommandTimeoutError) &&
        /timed out/.test(err.message),
    );
  }

  for (const condition of ['waitFor', 'waitForAbsent', 'waitForTappable']) {
    page = {
      $flutterDriverResult: null as string | null,
      $flutterDriver(payload: string) {
        const cmd = JSON.parse(payload);
        this.$flutterDriverResult = JSON.stringify({
          isError: true,
          response: `Timeout while executing ${cmd.command}: timed out`,
        });
      },
    };
    assert.equal(await execute.call(driver, 'flutter:checkCondition', [condition, finder, 0]), false);
  }
});

it('gives a starting app 10 s to load the extension, however short the implicit wait is', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  let page: Record<string, unknown> = {};
  const received: string[] = [];
  t.mock.method(
    Chromedriver.prototype,
    'sendCommand',
    async (_url: string, _method: string, {script, args}: {script: string; args: unknown[]}) => {
      const result = compileFunction(script, [], {contextExtensions: [{window: page}]})(...args);
      if (result === false) {
        // The extension is not there yet. It loads before the next look.
        now += 9_900;
        page = {
          $flutterDriverResult: null as string | null,
          $flutterDriver(payload: string) {
            received.push(JSON.parse(payload).command);
            this.$flutterDriverResult = JSON.stringify({isError: false, response: {text: 'ready'}});
          },
        };
      }
      return result;
    },
  );
  const driver = {
    implicitWaitMs: 1000,
    _transport: new ChromiumTransport(new DesktopChromium()),
    _executeElementCommand: executeElementCommand,
    log: {debug() {}},
  } as unknown as FlutterDriver;
  const finder = Buffer.from(JSON.stringify({finderType: 'ByText', text: 'ready'})).toString('base64');

  assert.equal(await getText.call(driver, finder), 'ready');
  page = {};
  await click.call(driver, finder);
  assert.deepEqual(received, ['get_text', 'waitForTappable', 'tap']);
});

it('anchors reply grace to command start and omits grace when only defaultTimeout is set', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  let startPolls = 0;
  let resultPolls = 0;
  let page: Record<string, unknown> = {};
  t.mock.method(
    Chromedriver.prototype,
    'sendCommand',
    async (_url: string, _method: string, {script, args}: {script: string; args: unknown[]}) => {
      if (script === 'return window.$flutterDriverResult') {
        resultPolls++;
        if (resultPolls === 1) {
          now += 520;
        } else if (resultPolls === 2) {
          page.$flutterDriverResult = JSON.stringify({
            isError: true,
            response: 'Timeout while executing waitFor: timed out',
          });
        }
      } else {
        startPolls++;
        if (startPolls === 1) {
          now += 40;
        } else if (startPolls === 2) {
          page = {
            $flutterDriverResult: null as string | null,
            $flutterDriver() {},
          };
        }
      }
      return compileFunction(script, [], {contextExtensions: [{window: page}]})(...args);
    },
  );

  const browser = new DesktopChromium();
  const whilePending = t.mock.fn(async () => {});
  await assert.rejects(browser.execute({command: 'waitFor', timeout: 50}, whilePending), FlutterCommandTimeoutError);
  assert.equal(whilePending.mock.callCount(), 0);
  assert.equal(startPolls, 2);
  assert.equal(resultPolls, 2);

  resultPolls = 0;
  page = {
    $flutterDriverResult: null as string | null,
    $flutterDriver() {},
  };
  await assert.rejects(
    browser.execute({command: 'waitFor'}, undefined, 50),
    (err: unknown) => err instanceof errors.TimeoutError && !(err instanceof FlutterCommandTimeoutError),
  );
  assert.equal(resultPolls, 1);
});

it('preserves explicit, default and unbounded Flutter web timeouts on the wire', async (t) => {
  const received: (string | undefined)[] = [];
  const page = {
    $flutterDriverResult: null as string | null,
    $flutterDriver(payload: string) {
      received.push(JSON.parse(payload).timeout);
      this.$flutterDriverResult = JSON.stringify({isError: false, response: 'Timeout while executing tap: text'});
    },
  };
  t.mock.method(
    Chromedriver.prototype,
    'sendCommand',
    async (_url: string, _method: string, {script, args}: {script: string; args: unknown[]}) =>
      compileFunction(script, [], {contextExtensions: [{window: page}]})(...args),
  );
  const browser = new DesktopChromium();
  const command = {command: 'tap'};
  await browser.execute(command);
  await browser.execute(command, undefined, null);
  await browser.execute(command, undefined, 12000);
  await browser.execute({...command, timeout: 0}, undefined, 10000);
  await browser.execute({...command, timeout: '0050'}, undefined, null);
  await assert.rejects(browser.execute({...command, timeout: '1.5'}), errors.InvalidArgumentError);
  assert.deepEqual(received, ['10000', undefined, '12000', '0', '50']);
});
