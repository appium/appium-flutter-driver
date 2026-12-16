import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {pinAndroidVmServicePort, withVmServiceExtras} from '../../lib/platforms/android.js';
import {pinIosVmServicePort, withVmServiceFlags} from '../../lib/platforms/ios.js';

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

describe('pinIosVmServicePort', () => {
  const flags = ['--vm-service-port=8283', '--disable-service-auth-codes'];
  const key = 'appium:processArguments';

  it('adds the flags and keeps the other arguments and the environment', () => {
    const w3c = {alwaysMatch: {[key]: {args: ['--foo'], env: {A: '1'}}}};
    const patched = pinIosVmServicePort(w3c as any, 'alwaysMatch', 8283) as any;
    assert.deepEqual(patched.alwaysMatch[key], {args: [...flags, '--foo'], env: {A: '1'}});
    assert.deepEqual(w3c.alwaysMatch[key].args, ['--foo'], 'the input is not changed');
  });

  it('creates the capability, and replaces earlier values of the flags', () => {
    assert.deepEqual((pinIosVmServicePort({alwaysMatch: {}} as any, 'alwaysMatch', 8283) as any).alwaysMatch[key], {
      args: flags,
    });
    const w3c = {alwaysMatch: {[key]: {args: ['--vm-service-port=1', '--disable-service-auth-codes', 'x']}}};
    assert.deepEqual((pinIosVmServicePort(w3c as any, 'alwaysMatch', 8283) as any).alwaysMatch[key].args, [
      ...flags,
      'x',
    ]);
  });

  it('patches the entry that carried the capability', () => {
    const patched = pinIosVmServicePort({alwaysMatch: {}, firstMatch: [{platformName: 'iOS'}]} as any, 0, 8283) as any;
    assert.deepEqual(patched.firstMatch[0][key], {args: flags});
    const w3c = {alwaysMatch: {}, firstMatch: [{[key]: {args: ['a']}}, {}]};
    const all = pinIosVmServicePort(w3c as any, 'alwaysMatch', 8283) as any;
    assert.deepEqual(all.firstMatch[0][key].args, [...flags, 'a']);
    assert.deepEqual(all.firstMatch[1][key].args, flags);
    assert.equal(key in all.alwaysMatch, false);
  });

  it('refuses a firstMatch request when alwaysMatch has arguments', () => {
    const w3c = {alwaysMatch: {[key]: {}}, firstMatch: [{}]};
    assert.throws(() => pinIosVmServicePort(w3c as any, 0, 8283), /must be in alwaysMatch too/);
  });

  it('rejects arguments of the wrong type', () => {
    assert.throws(
      () => pinIosVmServicePort({alwaysMatch: {[key]: '--foo'}} as any, 'alwaysMatch', 1),
      /must be an object/,
    );
    assert.throws(
      () => pinIosVmServicePort({alwaysMatch: {[key]: {args: '--foo'}}} as any, 'alwaysMatch', 1),
      /args' must be an array/,
    );
  });
});

describe('withVmServiceFlags', () => {
  it('puts the flags first and keeps other values as they are', () => {
    assert.deepEqual(withVmServiceFlags(['--vm-service-port=1', 'a', 5, '--disable-service-auth-codes'], 9), [
      '--vm-service-port=9',
      '--disable-service-auth-codes',
      'a',
      5,
    ]);
  });
});
