import assert from 'node:assert/strict';
import {it} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {errors} from 'appium/driver.js';

import {getClipboard, setClipboard} from '../build/lib/commands/clipboard.js';
import {scrollUntilTapable, scrollUntilVisible} from '../build/lib/commands/execute/scroll.js';
import type {FlutterDriver} from '../build/lib/driver.js';

it('returns the native clipboard payload, including an empty clipboard', async () => {
  for (const value of ['YQ==', '']) {
    const driver = {proxydriver: {getClipboard: async () => value}} as unknown as FlutterDriver;
    assert.equal(await getClipboard.call(driver, 'plaintext'), value);
  }
});

it('validates clipboard writes before forwarding and preserves binary content', async () => {
  const writes: unknown[][] = [];
  const driver = {
    proxydriver: {setClipboard: async (...args: unknown[]) => writes.push(args)},
  } as unknown as FlutterDriver;
  for (const [value, type] of [
    ['!!!', 'image'],
    ['/w==', 'plaintext'],
    ['=', 'plaintext'],
    [' \t\n', 'plaintext'],
    ['YQ=', 'plaintext'],
    ['YR', 'plaintext'],
  ]) {
    await assert.rejects(setClipboard.call(driver, value, type), errors.InvalidArgumentError);
  }
  for (const [value, type] of [
    ['', 'plaintext'],
    ['YQ', 'plaintext'],
    ['Y Q==\n', 'plaintext'],
    ['/w==', 'image'],
    ['YQ==', 'url'],
  ]) {
    await setClipboard.call(driver, value, type);
  }
  assert.deepEqual(writes, [
    ['', 'plaintext'],
    ['YQ==', 'plaintext'],
    ['YQ==', 'plaintext'],
    ['/w==', 'image'],
    ['YQ==', 'url'],
  ]);
});

for (const [wait, scrollUntil] of [
  ['waitFor', scrollUntilVisible],
  ['waitForTappable', scrollUntilTapable],
] as const) {
  const options = {item: 'target', alignment: 0.5, dxScroll: 0, dyScroll: -60, durationMilliseconds: 50};

  it(`${wait}: rejects invalid gesture options before waiting for the target`, async () => {
    const calls: string[] = [];
    const driver = {
      executeElementCommand: async (cmd: string) => calls.push(cmd),
    } as unknown as FlutterDriver;
    for (const invalid of [
      {dyScroll: 0},
      {frequency: 'fast'},
      {durationMilliseconds: '50'},
      {waitTimeoutMilliseconds: 2_147_483_648},
    ]) {
      await assert.rejects(
        scrollUntil(driver, 'list', {...options, ...invalid} as typeof options),
        errors.InvalidArgumentError,
      );
    }
    assert.deepEqual(calls, []);
  });

  it(`${wait}: skips a gesture longer than the remaining timeout`, async () => {
    const calls: string[] = [];
    const driver = {
      executeElementCommand: async (cmd: string) => {
        calls.push(cmd);
        await delay(cmd === 'scroll' ? 140 : 70);
      },
    } as unknown as FlutterDriver;
    await assert.rejects(scrollUntil(driver, 'list', {...options, waitTimeoutMilliseconds: 20}), errors.TimeoutError);
    assert.deepEqual(calls, [wait]);
  });

  it(`${wait}: applies the remaining budget to alignment even if the VM stops replying`, async () => {
    const calls: {cmd: string; timeout?: number}[] = [];
    const driver = {
      executeElementCommand: async (cmd: string, _finder: string, args: {timeout?: number}) => {
        calls.push({cmd, timeout: args.timeout});
        await delay(cmd === 'scrollIntoView' ? 180 : 10);
      },
    } as unknown as FlutterDriver;
    await assert.rejects(scrollUntil(driver, 'list', {...options, waitTimeoutMilliseconds: 100}), errors.TimeoutError);
    const alignment = calls.find((c) => c.cmd === 'scrollIntoView');
    assert.ok(typeof alignment?.timeout === 'number' && alignment.timeout > 0 && alignment.timeout < 100);
    assert.ok(
      calls.some((c) => c.cmd === 'scroll' && typeof c.timeout === 'number' && c.timeout > 0 && c.timeout <= 100),
    );
  });

  it(`${wait}: leaves the Flutter calls unbounded when the timeout is omitted`, async () => {
    const driver = {
      executeElementCommand: async (_cmd: string, _finder: string, args: object) => {
        assert.ok(!Object.hasOwn(args, 'timeout'));
        await delay(1);
      },
    } as unknown as FlutterDriver;
    await scrollUntil(driver, 'list', options);
  });
}
