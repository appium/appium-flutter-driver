import assert from 'node:assert/strict';
import {test} from 'node:test';

import {byText, byValueKey} from 'appium-flutter-finder';
import {remote} from 'webdriverio';

test('waits for a Flutter widget, taps it, and reads the updated counter', async () => {
  const driver = await remote({
    hostname: '127.0.0.1',
    port: 4723,
    connectionRetryCount: 0,
    capabilities: {
      platformName: process.platform === 'darwin' ? 'Mac' : 'Linux',
      browserName: 'chrome',
      'wdio:enforceWebDriverClassic': true,
      'appium:automationName': 'Flutter',
      'appium:headless': true,
    },
  });
  try {
    await driver.url('http://127.0.0.1:8080');
    const button = byValueKey('increment');
    const count = byValueKey('count');
    await driver.execute('flutter:waitFor', button, 30000);
    assert.equal(await driver.getElementText(count), '0');
    assert.equal(await driver.execute('flutter:waitForTappable', button, 5000), button);
    await driver.elementClick(button);
    const previousCount = byText('0');
    assert.equal(await driver.execute('flutter:waitForAbsent', previousCount, 5000), previousCount);
    assert.equal(await driver.getElementText(count), '1');
  } finally {
    await driver.deleteSession();
  }
});
