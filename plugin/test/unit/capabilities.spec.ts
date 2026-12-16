import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
  extractFlutterCaps,
  parseFlutterOptions,
  pinAndroidVmServicePort,
  platformOf,
  requestCap,
  resultCap,
  withVmServiceExtras,
} from '../../lib/capabilities.js';

describe('parseFlutterOptions', () => {
  it('applies defaults for `true`', () => {
    assert.deepEqual(parseFlutterOptions(true), {connectTimeout: 60_000, initialContext: 'FLUTTER'});
  });

  it('keeps valid options', () => {
    const raw = {
      connectTimeout: 5000,
      initialContext: 'NATIVE_APP',
      vmServicePort: 8284,
      isolateId: 'isolates/1',
      appId: 'io.appium.flutter_test_app',
      adbPort: 5038,
      remoteAdbHost: 'adb.example.com',
    };
    assert.deepEqual(parseFlutterOptions(raw), raw);
  });

  it('accepts a VM service URL', () => {
    const vmServiceUrl = 'ws://127.0.0.1:8283/abc=/ws';
    assert.equal(parseFlutterOptions({vmServiceUrl}).vmServiceUrl, vmServiceUrl);
  });

  it('rejects values that are neither true nor an object', () => {
    for (const raw of [false, 'yes', 1, null, [], undefined]) {
      assert.throws(() => parseFlutterOptions(raw), /must be true or an object/);
    }
  });

  it('rejects unknown options and lists the known ones', () => {
    assert.throws(
      () => parseFlutterOptions({dartVmServicePort: 1}),
      /dartVmServicePort.*Known options: .*vmServicePort/,
    );
  });

  it('validates every option', () => {
    const bad: [Record<string, unknown>, RegExp][] = [
      [{connectTimeout: 0}, /connectTimeout' must be an integer >= 1$/],
      [{connectTimeout: '5'}, /connectTimeout/],
      [{vmServicePort: 0}, /vmServicePort/],
      [{vmServicePort: 70000}, /vmServicePort/],
      [{adbPort: 1.5}, /adbPort/],
      [{initialContext: 'WEBVIEW_1'}, /initialContext/],
      [{vmServiceUrl: 'localhost:8283'}, /vmServiceUrl/],
      [{vmServiceUrl: 'ftp://127.0.0.1/'}, /vmServiceUrl/],
      [{vmServiceUrl: 7}, /vmServiceUrl/],
      [{isolateId: ''}, /isolateId/],
      [{appId: 5}, /appId/],
      [{remoteAdbHost: ' '}, /remoteAdbHost/],
    ];
    for (const [raw, message] of bad) {
      assert.throws(() => parseFlutterOptions(raw), message, JSON.stringify(raw));
    }
  });

  it('rejects a URL together with a port', () => {
    assert.throws(
      () => parseFlutterOptions({vmServiceUrl: 'ws://127.0.0.1:1/ws', vmServicePort: 8283}),
      /cannot be combined/,
    );
  });
});

describe('extractFlutterCaps', () => {
  it('returns no options and an untouched copy without the capability', () => {
    const w3c = {alwaysMatch: {platformName: 'Android'}, firstMatch: [{}]};
    const {options, caps} = extractFlutterCaps(w3c as any);
    assert.equal(options, undefined);
    assert.deepEqual(caps, w3c);
  });

  it('strips the capability from alwaysMatch', () => {
    const w3c = {alwaysMatch: {platformName: 'Android', 'appium:flutter': {connectTimeout: 100}}};
    const {options, caps} = extractFlutterCaps(w3c as any);
    assert.equal(options?.connectTimeout, 100);
    assert.deepEqual(caps, {alwaysMatch: {platformName: 'Android'}});
    assert.ok('appium:flutter' in w3c.alwaysMatch, 'the input is not modified');
  });

  it('finds the capability inside appium:options', () => {
    const w3c = {alwaysMatch: {platformName: 'iOS', 'appium:options': {flutter: true, udid: 'abc'}}};
    const {options, caps} = extractFlutterCaps(w3c as any);
    assert.equal(options?.initialContext, 'FLUTTER');
    const always = caps.alwaysMatch as Record<string, unknown>;
    assert.equal('appium:flutter' in always, false);
    assert.equal(always['appium:udid'], 'abc');
  });

  it('supports the only firstMatch entry', () => {
    const w3c = {alwaysMatch: {}, firstMatch: [{'appium:flutter': true}]};
    const {options, caps} = extractFlutterCaps(w3c as any);
    assert.ok(options);
    assert.deepEqual(caps.firstMatch, [{}]);
  });

  it('rejects the capability in one of several firstMatch entries', () => {
    const w3c = {alwaysMatch: {}, firstMatch: [{'appium:flutter': true}, {platformName: 'iOS'}]};
    assert.throws(() => extractFlutterCaps(w3c as any), /alwaysMatch/);
  });

  it('rejects the capability in alwaysMatch and firstMatch together', () => {
    const w3c = {alwaysMatch: {'appium:flutter': true}, firstMatch: [{'appium:flutter': true}]};
    assert.throws(() => extractFlutterCaps(w3c as any), /only once/);
  });

  it('reports invalid options', () => {
    assert.throws(() => extractFlutterCaps({alwaysMatch: {'appium:flutter': 'x'}} as any), /must be true or an object/);
  });
});

describe('platformOf', () => {
  it('reads the platform from alwaysMatch or the first firstMatch entry that has one', () => {
    assert.equal(platformOf({alwaysMatch: {platformName: 'Android'}} as any), 'android');
    assert.equal(platformOf({alwaysMatch: {}, firstMatch: [{}, {platformName: 'iOS'}]} as any), 'ios');
    assert.equal(platformOf({alwaysMatch: {}} as any), undefined);
  });

  it('rejects capability sets that name different platforms', () => {
    assert.throws(
      () => platformOf({alwaysMatch: {}, firstMatch: [{platformName: 'Android'}, {platformName: 'iOS'}]} as any),
      /needs one platform.*android, ios/,
    );
    assert.equal(
      platformOf({alwaysMatch: {platformName: 'Android'}, firstMatch: [{platformName: 'ANDROID'}]} as any),
      'android',
    );
  });
});

describe('requestCap', () => {
  it('reads a prefixed capability from alwaysMatch or the first firstMatch entry that has it', () => {
    assert.equal(requestCap({alwaysMatch: {'appium:adbPort': 5038}} as any, 'adbPort'), 5038);
    assert.equal(requestCap({alwaysMatch: {}, firstMatch: [{}, {'appium:adbPort': 1}]} as any, 'adbPort'), 1);
    assert.equal(requestCap({alwaysMatch: {}} as any, 'adbPort'), undefined);
  });
});

describe('withVmServiceExtras', () => {
  it('leaves the rest of the arguments untouched, whitespace included', () => {
    assert.equal(
      withVmServiceExtras('--es msg "a  b" --ei vm-service-port 1', 2),
      '--ei vm-service-port 2 --ez disable-service-auth-codes true --es msg "a  b"',
    );
  });

  it('puts the extras in front of the arguments', () => {
    assert.equal(withVmServiceExtras('', 8283), '--ei vm-service-port 8283 --ez disable-service-auth-codes true');
    assert.equal(
      withVmServiceExtras('--es mode test', 8283),
      '--ei vm-service-port 8283 --ez disable-service-auth-codes true --es mode test',
    );
  });

  it('does not touch flag-like text inside quoted values', () => {
    assert.equal(
      withVmServiceExtras('--es message "use --ei vm-service-port 123 here" --ei vm-service-port 5', 2),
      '--ei vm-service-port 2 --ez disable-service-auth-codes true --es message "use --ei vm-service-port 123 here"',
    );
    assert.equal(
      withVmServiceExtras("--es m 'a --ez disable-service-auth-codes false'", 2),
      "--ei vm-service-port 2 --ez disable-service-auth-codes true --es m 'a --ez disable-service-auth-codes false'",
    );
  });

  it('replaces extras for the same flags', () => {
    assert.equal(
      withVmServiceExtras('--ei vm-service-port 1 --es a b --ez disable-service-auth-codes false', 2),
      '--ei vm-service-port 2 --ez disable-service-auth-codes true --es a b',
    );
  });
});

describe('pinAndroidVmServicePort', () => {
  const extras = '--ei vm-service-port 8283 --ez disable-service-auth-codes true';

  it('patches alwaysMatch without modifying the input', () => {
    const w3c = {alwaysMatch: {platformName: 'Android'}};
    const patched = pinAndroidVmServicePort(w3c as any, 'alwaysMatch', 8283) as any;
    assert.equal(patched.alwaysMatch['appium:optionalIntentArguments'], extras);
    assert.deepEqual(w3c, {alwaysMatch: {platformName: 'Android'}});
  });

  it('patches the only firstMatch entry', () => {
    const patched = pinAndroidVmServicePort({alwaysMatch: {}, firstMatch: [{platformName: 'Android'}]} as any, 0, 8283);
    assert.equal((patched as any).firstMatch[0]['appium:optionalIntentArguments'], extras);
  });

  it('patches every candidate when one has its own arguments (Appium rejects the key in both places)', () => {
    const w3c = {alwaysMatch: {}, firstMatch: [{'appium:optionalIntentArguments': '--es a b'}, {}]};
    const patched = pinAndroidVmServicePort(w3c as any, 'alwaysMatch', 8283) as any;
    assert.equal(patched.firstMatch[0]['appium:optionalIntentArguments'], `${extras} --es a b`);
    assert.equal(patched.firstMatch[1]['appium:optionalIntentArguments'], extras);
    assert.equal('appium:optionalIntentArguments' in patched.alwaysMatch, false);
  });

  it('refuses a firstMatch request when alwaysMatch has arguments', () => {
    const w3c = {alwaysMatch: {'appium:optionalIntentArguments': ''}, firstMatch: [{}]};
    assert.throws(() => pinAndroidVmServicePort(w3c as any, 0, 8283), /must be in alwaysMatch too/);
  });

  it('rejects arguments that are not a string', () => {
    const w3c = {alwaysMatch: {'appium:optionalIntentArguments': ['--es']}};
    assert.throws(() => pinAndroidVmServicePort(w3c as any, 'alwaysMatch', 8283), /must be a string/);
  });
});

describe('resultCap', () => {
  it('reads values with or without the prefix and ignores empty or non-string ones', () => {
    assert.equal(resultCap({udid: 'a'}, 'udid'), 'a');
    assert.equal(resultCap({'appium:udid': 'b'}, 'udid'), 'b');
    assert.equal(resultCap({udid: ''}, 'udid'), undefined);
    assert.equal(resultCap({udid: 5}, 'udid'), undefined);
    assert.equal(resultCap(null, 'udid'), undefined);
  });
});
