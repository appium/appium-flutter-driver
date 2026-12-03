import assert from 'node:assert/strict';
import {it} from 'node:test';
import {compileFunction} from 'node:vm';

import {Chromedriver} from 'appium-chromedriver';

import {DesktopChrome} from '../build/lib/sessions/desktop-chrome.js';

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

  const browser = new DesktopChrome();
  const finder = {finderType: 'ByText', text: 'a "quoted" label'};
  await assert.rejects(browser.execute({command: 'waitFor', ...finder, timeout: 0}), /timed out/);
  await assert.rejects(browser.execute({command: 'tap', ...finder}), /previous Flutter command is pending/);
  assert.deepEqual(received, [{command: 'waitFor', ...finder, timeout: '0'}]);

  page.$flutterDriverResult = JSON.stringify({isError: false, response: {text: 'stale'}});
  assert.deepEqual(await browser.execute({command: 'get_text', ...finder}), {text: 'current'});
});
