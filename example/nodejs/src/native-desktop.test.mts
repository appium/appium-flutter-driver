import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';

import {byValueKey} from 'appium-flutter-finder';
import {remote} from 'webdriverio';

// flutter run --machine emits the authenticated WebSocket URL for this instance.
async function findServiceUrl() {
  if (process.env.FLUTTER_VM_SERVICE_WS_URI) return process.env.FLUTTER_VM_SERVICE_WS_URI;
  const deadline = Date.now() + 180000;
  do {
    const log = await readFile(process.env.FLUTTER_MACHINE_LOG, 'utf8');
    for (const line of log.split(/\r?\n/)) {
      if (!line.startsWith('[') || !line.endsWith(']')) continue;
      const events = JSON.parse(line);
      const url = events.find(event => event.event === 'app.debugPort')?.params.wsUri;
      if (url) return url;
    }
    await delay(250);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for the desktop app Dart VM Service');
}

test('attaches to the desktop counter and reconnects to the same app', async () => {
  const uri = await findServiceUrl();
  const attach = () => remote({
    hostname: '127.0.0.1',
    port: 4723,
    logLevel: 'error',
    connectionRetryCount: 0,
    capabilities: {
      platformName: process.env.FLUTTER_TEST_PLATFORM ?? (process.platform === 'win32' ? 'Windows' : 'Mac'),
      'appium:automationName': 'Flutter',
      'appium:observatoryWsUri': uri,
      'wdio:enforceWebDriverClassic': true,
    },
  });
  const button = byValueKey('increment');
  const counter = byValueKey('count');
  const first = await attach();
  try {
    await first.execute('flutter:waitFor', button, 10000);
    assert.equal(await first.getElementText(counter), '0');
    await first.elementClick(button);
    assert.equal(await first.getElementText(counter), '1');
  } finally {
    await first.deleteSession();
  }
  const second = await attach();
  try {
    assert.equal(await second.getElementText(counter), '1');
  } finally {
    await second.deleteSession();
  }
});
