import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
  assertKnownPlatformOptions,
  extractFlutterCaps,
  getGuaranteedCap,
  parseFlutterOptions,
  platformOf,
  getRequestCap,
  getResultCap,
} from '../../lib/capabilities.js';

describe('parseFlutterOptions', () => {
  it('applies defaults for `true`', () => {
    assert.deepEqual(parseFlutterOptions(true), {
      connectTimeout: 60_000,
      initialContext: 'FLUTTER',
      platformOptions: {},
    });
  });

  it('keeps valid options', () => {
    const raw = {
      connectTimeout: 5000,
      initialContext: 'NATIVE_APP',
      vmServicePort: 8284,
      isolateId: 'isolates/1',
      appId: 'io.appium.flutter_test_app',
    };
    assert.deepEqual(parseFlutterOptions(raw), {...raw, platformOptions: {}});
  });

  it('leaves the options of a platform to the platform', () => {
    const {platformOptions} = parseFlutterOptions({adbPort: 'x', other: 1});
    assert.deepEqual(platformOptions, {adbPort: 'x', other: 1});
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

  it('rejects the platform options that the platform does not have, and lists the known ones', () => {
    const {platformOptions} = parseFlutterOptions({dartVmServicePort: 1, adbPort: 5038});
    assert.throws(
      () => assertKnownPlatformOptions(platformOptions, ['adbPort']),
      /dartVmServicePort\. Known options: adbPort, appId, connectTimeout, .*vmServicePort/,
    );
    assertKnownPlatformOptions({adbPort: 1}, ['adbPort']);
  });

  it('validates every option', () => {
    const bad: [Record<string, unknown>, RegExp][] = [
      [{connectTimeout: 0}, /connectTimeout' must be an integer >= 1$/],
      [{connectTimeout: '5'}, /connectTimeout/],
      [{vmServicePort: 0}, /vmServicePort/],
      [{vmServicePort: 70000}, /vmServicePort/],
      [{initialContext: 'WEBVIEW_1'}, /initialContext/],
      [{vmServiceUrl: 'localhost:8283'}, /vmServiceUrl/],
      [{vmServiceUrl: 'ftp://127.0.0.1/'}, /vmServiceUrl/],
      [{vmServiceUrl: 7}, /vmServiceUrl/],
      [{isolateId: ''}, /isolateId/],
      [{appId: 5}, /appId/],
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

describe('getRequestCap', () => {
  it('reads a prefixed capability from alwaysMatch or the first firstMatch entry that has it', () => {
    assert.equal(getRequestCap({alwaysMatch: {'appium:adbPort': 5038}} as any, 'adbPort'), 5038);
    assert.equal(getRequestCap({alwaysMatch: {}, firstMatch: [{}, {'appium:adbPort': 1}]} as any, 'adbPort'), 1);
    assert.equal(getRequestCap({alwaysMatch: {}} as any, 'adbPort'), undefined);
  });
});

describe('getGuaranteedCap', () => {
  it('reads the value that applies to every candidate', () => {
    assert.equal(getGuaranteedCap({alwaysMatch: {'appium:udid': 'a'}} as any, 'udid'), 'a');
    assert.equal(getGuaranteedCap({alwaysMatch: {'appium:udid': 'a'}, firstMatch: [{}, {}]} as any, 'udid'), 'a');
    assert.equal(getGuaranteedCap({alwaysMatch: {}, firstMatch: [{'appium:udid': 'b'}]} as any, 'udid'), 'b');
  });

  it('ignores values that only some candidates have', () => {
    assert.equal(getGuaranteedCap({alwaysMatch: {}, firstMatch: [{}, {'appium:udid': 'b'}]} as any, 'udid'), undefined);
    assert.equal(
      getGuaranteedCap({alwaysMatch: {}, firstMatch: [{'appium:udid': 'a'}, {'appium:udid': 'b'}]} as any, 'udid'),
      undefined,
    );
    assert.equal(getGuaranteedCap({alwaysMatch: {}} as any, 'udid'), undefined);
  });
});

describe('getResultCap', () => {
  it('reads values with or without the prefix and ignores empty or non-string ones', () => {
    assert.equal(getResultCap({udid: 'a'}, 'udid'), 'a');
    assert.equal(getResultCap({'appium:udid': 'b'}, 'udid'), 'b');
    assert.equal(getResultCap({udid: ''}, 'udid'), undefined);
    assert.equal(getResultCap({udid: 5}, 'udid'), undefined);
    assert.equal(getResultCap(null, 'udid'), undefined);
  });
});
