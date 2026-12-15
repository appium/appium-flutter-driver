import assert from 'node:assert/strict';
import {it, mock} from 'node:test';

import {FlutterDriver} from '../build/lib/driver.js';
import {reConnectFlutterDriver} from '../build/lib/sessions/session.js';

const UNSUPPORTED = /Unsupported platformName: Plan9\. Only the following platforms are supported: /;

it('reConnectFlutterDriver rejects when platformName is missing', async () => {
  const driver = new FlutterDriver({}, false);
  await assert.rejects(reConnectFlutterDriver.call(driver, {}), /No platformName was given/);
});

it('reConnectFlutterDriver rejects an unsupported platformName', async () => {
  const driver = new FlutterDriver({}, false);
  await assert.rejects(reConnectFlutterDriver.call(driver, {platformName: 'Plan9'}), UNSUPPORTED);
});

it('createSession rejects an unsupported platformName and cleans up', async () => {
  const driver = new FlutterDriver({}, false);
  const deleteSession = mock.method(driver, 'deleteSession', async () => {});
  await assert.rejects(
    driver.createSession({alwaysMatch: {platformName: 'Plan9'}, firstMatch: [{}]} as any),
    UNSUPPORTED,
  );
  assert.equal(deleteSession.mock.callCount(), 1);
});
