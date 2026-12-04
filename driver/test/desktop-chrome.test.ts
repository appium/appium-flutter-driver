import assert from 'node:assert/strict';
import {it} from 'node:test';
import {compileFunction} from 'node:vm';

import {Chromedriver} from 'appium-chromedriver';

import {DesktopChromium} from '../build/lib/sessions/desktop-chromium.js';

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
  permission = 'prompt';
  await assert.rejects(chrome.clipboard('plaintext', ''), /clipboard-write permission/);
  assert.equal(Buffer.from(text).toString('base64'), encoded);
  await assert.rejects(chrome.clipboard('image'), /plaintext only/);
});
