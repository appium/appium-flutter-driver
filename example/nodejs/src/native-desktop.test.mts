import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';

import {remote} from 'webdriverio';

import * as scenarios from './scenarios.mts';

function serviceUrlFromMachineLog(log: string) {
  for (const line of log.split(/\r?\n/)) {
    if (!line.startsWith('[') || !line.endsWith(']')) continue;
    const events = JSON.parse(line);
    const url = events.find(event => event.event === 'app.debugPort')?.params.wsUri;
    if (url) return url;
    if (events.some(event => event.event === 'app.stop')) {
      throw new Error('Flutter stopped before publishing the VM Service URL. See flutter-errors.log.');
    }
  }
}

async function checkFlutterExitFile(path: string) {
  let exitCode: string;
  try {
    exitCode = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error(`flutter run exited (${exitCode.trim()}). See flutter-errors.log.`);
}

async function findServiceUrl() {
  if (process.env.FLUTTER_VM_SERVICE_WS_URI) return process.env.FLUTTER_VM_SERVICE_WS_URI;
  const deadline = Date.now() + 10 * 60 * 1000;
  do {
    const log = await readFile(process.env.FLUTTER_MACHINE_LOG, 'utf8');
    const url = serviceUrlFromMachineLog(log);
    if (url) return url;
    if (process.env.FLUTTER_EXIT_FILE) {
      await checkFlutterExitFile(process.env.FLUTTER_EXIT_FILE);
    }
    await delay(250);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for the desktop app Dart VM Service');
}

test('attaches to the desktop counter and reconnects to the same app', {timeout: 10 * 60_000}, async (t) => {
  const endpoint = new URL(await findServiceUrl());
  const expectedEndpoint = new URL(endpoint);
  if (endpoint.hostname === '127.0.0.1') endpoint.hostname = 'localhost';
  if (expectedEndpoint.hostname === 'localhost') expectedEndpoint.hostname = '127.0.0.1';
  const attach = () => remote({
    hostname: '127.0.0.1',
    port: 4723,
    logLevel: 'error',
    connectionRetryCount: 0,
    capabilities: {
      platformName: process.env.FLUTTER_TEST_PLATFORM ?? (process.platform === 'win32' ? 'Windows' : 'Mac'),
      'appium:automationName': 'Flutter',
      'appium:observatoryWsUri': endpoint.href,
      'wdio:enforceWebDriverClassic': true,
    },
  });
  const step = scenarios.steps(t);
  const {button, count} = scenarios.keys;
  const driver = await attach();
  let beforeDetach;
  try {
    await driver.execute('flutter:waitFor', button, 30000);
    await step('finder waits, assertions, and element gestures', () => scenarios.finderAndGestures(driver));

    await step('session health, synchronization, and application data', async () => {
      assert.equal(await driver.execute('flutter:getVMServiceUrl'), expectedEndpoint.href);
      const isolate = await driver.execute('flutter:getIsolate');
      const vm = await driver.execute('flutter:getVMInfo');
      assert.ok(vm.isolates.some(entry => entry.id === isolate.id));
      assert.equal((await driver.execute('flutter:setIsolateId', isolate.id)).id, isolate.id);
      await driver.execute('flutter:clearTimeline');
      await driver.execute('flutter:connectObservatoryWsUrl');
      await scenarios.healthAndData(driver);
    });

    await step('geometry, diagnostics, semantics, and screenshot', async () => {
      await scenarios.geometry(driver);
      await scenarios.screenshot(driver);
      await driver.execute('flutter:waitUntilNoTransientCallbacks');
    });

    await step('text entry, clearing, and submitting', async () => {
      for (const enabled of [false, true]) {
        const reply = await driver.execute('flutter:setTextEntryEmulation', enabled);
        assert.equal(reply.isError, false);
      }
      await scenarios.textEntry(driver);
    });

    await step('scrolls until lazy list items become visible and tappable', () =>
      scenarios.scrolling(driver, {
        dyScroll: -100,
        durationMilliseconds: 400,
        waitTimeoutMilliseconds: 30000,
        intoViewTimeout: 5000,
      }),
    );

    await step('registered application command extensions', () => scenarios.commandExtensions(driver));

    beforeDetach = await driver.getElementText(count);
  } finally {
    await driver.deleteSession();
  }
  const second = await attach();
  try {
    assert.equal(await second.getElementText(count), beforeDetach);
  } finally {
    await second.deleteSession();
  }
});
