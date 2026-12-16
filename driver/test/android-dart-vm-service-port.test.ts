import assert from 'node:assert/strict';
import {afterEach, beforeEach, it, mock} from 'node:test';

import {AndroidUiautomator2Driver} from 'appium-uiautomator2-driver';

import {AndroidPlatform} from '../lib/platforms/android.js';

const noopLog = {info() {}, debug() {}, warn() {}, error() {}};
type Capabilities = Record<string, unknown>;
const w3cCaps = (alwaysMatch: Capabilities = {}, firstMatch: Capabilities[] = [{}]) => ({alwaysMatch, firstMatch});
const INJECTED = '--ei vm-service-port 9123 --ez disable-service-auth-codes true';

let forwardedArgs: unknown[];

beforeEach(() => {
  forwardedArgs = [];
  mock.method(AndroidUiautomator2Driver.prototype, 'createSession', async (...args: unknown[]) => {
    forwardedArgs = args;
  });
});

afterEach(() => mock.restoreAll());

// Without `app`/`appPackage`, startAndroidSession returns right after creating the UiAutomator2
// session, so these tests only exercise what gets forwarded to UiAutomator2.
const start = (caps: Capabilities, forwarded: ReturnType<typeof w3cCaps>) =>
  new AndroidPlatform().start({log: noopLog} as never, caps, forwarded as never);

it('forwards the injected VM service intent extras to UiAutomator2', async () => {
  const forwarded = w3cCaps({'appium:dartVmServicePort': 9123});

  await start({dartVmServicePort: 9123}, forwarded);

  assert.deepEqual(forwardedArgs, [forwarded]);
  assert.equal(forwarded.alwaysMatch['appium:optionalIntentArguments'], INJECTED);
});

it('keeps other intent arguments and replaces stale VM service extras', async () => {
  const optionalIntentArguments = '--es mode test --ei vm-service-port 1 --ez disable-service-auth-codes true';
  const forwarded = w3cCaps({'appium:dartVmServicePort': 9123}, [
    {'appium:optionalIntentArguments': optionalIntentArguments},
  ]);

  await start({dartVmServicePort: 9123, optionalIntentArguments}, forwarded);

  assert.equal(forwarded.alwaysMatch['appium:optionalIntentArguments'], `--es mode test ${INJECTED}`);
  assert.deepEqual(forwarded.firstMatch, [{}]);
});

it('forwards the W3C caps unchanged when dartVmServicePort is not set', async () => {
  const forwarded = w3cCaps({'appium:optionalIntentArguments': '--es mode test'});

  await start({optionalIntentArguments: '--es mode test'}, forwarded);

  assert.deepEqual(forwardedArgs[0], w3cCaps({'appium:optionalIntentArguments': '--es mode test'}));
});
