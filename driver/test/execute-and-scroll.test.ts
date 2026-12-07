import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {errors} from 'appium/driver.js';

import {assertNotVisible, assertTappable, assertVisible, type FinderInput} from '../build/lib/commands/assertions.js';
import {execute} from '../build/lib/commands/execute.js';
import {
  longTap,
  scroll,
  scrollIntoView,
  scrollUntilTapable,
  scrollUntilVisible,
} from '../build/lib/commands/execute/scroll.js';
import type {FlutterDriver} from '../build/lib/driver.js';

function encodeFinder(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function createDriverMock(response: unknown = {}) {
  const calls: unknown[][] = [];
  const driver = {
    async executeElementCommand(...args: unknown[]) {
      calls.push(args);
      return response;
    },
  } as unknown as FlutterDriver;
  return {driver, calls};
}

describe('Flutter execute command mapping', () => {
  const finder = 'finder-b64';

  it('maps getLayerTree with optional timeout', async () => {
    const {driver, calls} = createDriverMock({tree: 'layer-tree'});
    assert.equal(await execute.call(driver, 'flutter:getLayerTree', []), 'layer-tree');
    assert.equal(await execute.call(driver, 'flutter:getLayerTree', [1500]), 'layer-tree');
    assert.deepEqual(calls, [
      ['get_layer_tree', '', {timeout: undefined}],
      ['get_layer_tree', '', {timeout: 1500}],
    ]);
  });

  for (const [command, offsetType] of [
    ['getBottomLeft', 'bottomLeft'],
    ['getBottomRight', 'bottomRight'],
    ['getCenter', 'center'],
    ['getTopLeft', 'topLeft'],
    ['getTopRight', 'topRight'],
  ] as const) {
    it(`maps ${command} to get_offset (${offsetType})`, async () => {
      const point = {dx: 12, dy: 34};
      const {driver, calls} = createDriverMock(point);
      assert.deepEqual(await execute.call(driver, `flutter:${command}`, [finder]), point);
      assert.deepEqual(calls, [['get_offset', finder, {offsetType}]]);
    });
  }

  it('setSemantics validates boolean input and returns changedState', async () => {
    const {driver, calls} = createDriverMock({changedState: true});
    assert.equal(await execute.call(driver, 'flutter:setSemantics', [true, 500]), true);
    assert.equal(await execute.call(driver, 'flutter:setSemantics', [false]), true);
    assert.deepEqual(calls, [
      ['set_semantics', '', {enabled: true, timeout: 500}],
      ['set_semantics', '', {enabled: false, timeout: undefined}],
    ]);

    for (const invalid of [undefined, null, 'true', 1, {}]) {
      await assert.rejects(execute.call(driver, 'flutter:setSemantics', [invalid]), errors.InvalidArgumentError);
    }
    assert.equal(calls.length, 2);
  });

  it('waitUntilNoTransientCallbacks forwards optional timeout', async () => {
    const {driver, calls} = createDriverMock({ok: true});
    await execute.call(driver, 'flutter:waitUntilNoTransientCallbacks', []);
    await execute.call(driver, 'flutter:waitUntilNoTransientCallbacks', [2500]);
    assert.deepEqual(calls, [
      ['waitForCondition', '', {conditionName: 'NoTransientCallbacksCondition', timeout: undefined}],
      ['waitForCondition', '', {conditionName: 'NoTransientCallbacksCondition', timeout: 2500}],
    ]);
  });

  it('dispatches forceGC and clipboard execute commands on desktop Chromium', async (t) => {
    const collectGarbage = t.mock.fn(async () => {});
    const clipboard = t.mock.fn(async (..._args: unknown[]) => 'Y2xpcA==');
    const driver = {desktopChromium: {collectGarbage, clipboard}} as unknown as FlutterDriver;

    await execute.call(driver, 'flutter:forceGC', []);
    assert.equal(collectGarbage.mock.callCount(), 1);

    assert.equal(await execute.call(driver, 'flutter:getClipboard', ['plaintext']), 'Y2xpcA==');
    assert.equal(await execute.call(driver, 'flutter:setClipboard', ['aGVsbG8=', 'plaintext']), 'Y2xpcA==');
    assert.deepEqual(
      clipboard.mock.calls.map((c) => c.arguments),
      [['plaintext'], ['plaintext', 'aGVsbG8=']],
    );

    await assert.rejects(execute.call(driver, 'flutter:setClipboard', [123, 'plaintext']), errors.InvalidArgumentError);
  });
});

describe('Flutter scroll and assertion helpers', () => {
  const finder = encodeFinder({finderType: 'ByValueKey', keyValueString: 'list', keyValueType: 'String'});
  const item = encodeFinder({finderType: 'ByText', text: 'Target'});

  it('scroll validates numeric args, rejects zero delta, and forwards explicit timeout/frequency', async () => {
    const {driver, calls} = createDriverMock({ok: true});
    await scroll(driver, finder, {dx: 0, dy: -120, durationMilliseconds: 40, frequency: 30}, 500);
    assert.deepEqual(calls, [
      ['scroll', finder, {dx: 0, dy: -120, duration: 40_000, frequency: 30, timeout: 500}, 500],
    ]);

    const invalidCases: Array<Parameters<typeof scroll>[2]> = [
      {dx: 0, dy: 0, durationMilliseconds: 10},
      {dx: '10' as unknown as number, dy: 0, durationMilliseconds: 10},
      {dx: 0, dy: '10' as unknown as number, durationMilliseconds: 10},
      {dx: 10, dy: 0, durationMilliseconds: '10' as unknown as number},
      {dx: 10, dy: 0, durationMilliseconds: 10, frequency: '60' as unknown as number},
    ];
    for (const opts of invalidCases) {
      await assert.rejects(scroll(driver, finder, opts), errors.InvalidArgumentError);
    }
    assert.equal(calls.length, 1);
  });

  it('longTap applies defaults and validates numeric options', async () => {
    const {driver, calls} = createDriverMock({});
    await longTap(driver, finder, {durationMilliseconds: 250, frequency: 45});
    assert.deepEqual(calls, [['scroll', finder, {dx: 0, dy: 0, duration: 250_000, frequency: 45}]]);

    await assert.rejects(
      longTap(driver, finder, {durationMilliseconds: '250' as unknown as number}),
      errors.InvalidArgumentError,
    );
    await assert.rejects(
      longTap(driver, finder, {durationMilliseconds: 250, frequency: '30' as unknown as number}),
      errors.InvalidArgumentError,
    );
  });

  it('scrollIntoView defaults alignment to 0, omits undefined timeout, and validates types', async () => {
    const {driver, calls} = createDriverMock({});
    await scrollIntoView(driver, finder, {} as {alignment: number});
    await scrollIntoView(driver, finder, {alignment: 0.25, timeout: 300}, 300);
    assert.deepEqual(calls, [
      ['scrollIntoView', finder, {alignment: 0}, undefined],
      ['scrollIntoView', finder, {alignment: 0.25, timeout: 300}, 300],
    ]);

    await assert.rejects(
      scrollIntoView(driver, finder, {alignment: 'top' as unknown as number}),
      errors.InvalidArgumentError,
    );
    await assert.rejects(
      scrollIntoView(driver, finder, {alignment: 0, timeout: '100' as unknown as number}),
      errors.InvalidArgumentError,
    );
  });

  it('scrollUntilVisible retries transient gesture errors until the finder resolves', async () => {
    let resolveTarget!: () => void;
    let scrollAttempts = 0;
    const cmds: string[] = [];
    const driver = {
      async executeElementCommand(cmd: string) {
        cmds.push(cmd);
        if (cmd === 'waitFor') {
          return await new Promise<void>((resolve) => {
            resolveTarget = resolve;
          });
        }
        if (cmd === 'scroll') {
          scrollAttempts += 1;
          if (scrollAttempts === 1) {
            throw new Error('transient scroll failure');
          }
          resolveTarget();
          return {};
        }
        return {aligned: true};
      },
    } as unknown as FlutterDriver;

    const result = await scrollUntilVisible(driver, finder, {
      item,
      alignment: 0.5,
      dyScroll: -80,
      durationMilliseconds: 10,
      waitTimeoutMilliseconds: 1000,
    });
    assert.deepEqual(result, {aligned: true});
    assert.equal(scrollAttempts, 2);
    assert.equal(cmds[0], 'waitFor');
    assert.equal(cmds.at(-1), 'scrollIntoView');
  });

  it('scrollUntilTapable drives desktop Chromium touch actions, recovers from action errors, and validates browser errors', async (t) => {
    const performActionsCalls: unknown[][] = [];
    let releaseCount = 0;
    let failFirstGesture = true;
    const elementCalls: unknown[][] = [];
    const desktopChromium = {
      viewportSize: t.mock.fn(async () => [400, 800] as [number, number]),
      performActions: t.mock.fn(async (actions: unknown[]) => {
        performActionsCalls.push(actions);
        if (failFirstGesture) {
          failFirstGesture = false;
          throw new Error('driver rejected gesture');
        }
      }),
      releaseActions: t.mock.fn(async () => {
        releaseCount += 1;
      }),
      execute: t.mock.fn(
        async (
          payload: Record<string, unknown>,
          onPoll: (remainingMs: number) => Promise<void>,
          _timeout: number | null,
        ) => {
          assert.equal(payload.command, 'waitForTappable');
          assert.equal(payload.finderType, 'ByText');
          await onPoll(500); // first attempt fails -> releaseActions
          await onPoll(500); // second attempt succeeds
          await onPoll(50); // less than duration + releasePauseMs -> skipped
          return {isError: false, response: {}};
        },
      ),
    };
    const driver = {
      desktopChromium,
      async executeElementCommand(cmd: string, el: string, args: unknown) {
        elementCalls.push([cmd, el, args]);
        if (cmd === 'get_offset') {
          return {dx: 200, dy: 400};
        }
        return {done: true};
      },
    } as unknown as FlutterDriver;

    const res = await scrollUntilTapable(driver, finder, {
      item,
      alignment: 0.2,
      dyScroll: -100,
      durationMilliseconds: 100,
      frequency: 60,
      waitTimeoutMilliseconds: 5000,
    });
    assert.deepEqual(res, {done: true});
    assert.equal(performActionsCalls.length, 2);
    assert.equal(releaseCount, 1);
    assert.equal(elementCalls[0][0], 'get_offset');
    assert.equal(elementCalls[1][0], 'scrollIntoView');

    // Rejects non-positive frequency or negative duration on Chromium path
    await assert.rejects(
      scrollUntilTapable(driver, finder, {item, dyScroll: -50, durationMilliseconds: -1}),
      errors.InvalidArgumentError,
    );
    await assert.rejects(
      scrollUntilTapable(driver, finder, {item, dyScroll: -50, frequency: 0}),
      errors.InvalidArgumentError,
    );

    // Rejects invalid viewport or Flutter error result
    desktopChromium.viewportSize.mock.mockImplementationOnce(async () => null as unknown as [number, number]);
    await assert.rejects(scrollUntilTapable(driver, finder, {item, dyScroll: -50}), /viewport dimensions/);

    desktopChromium.execute.mock.mockImplementationOnce(async () => ({isError: true, response: 'not found'}));
    await assert.rejects(scrollUntilTapable(driver, finder, {item, dyScroll: -50}), /Flutter waitForTappable failed/);
  });

  it('assertion helpers serialize every FinderInput variant and reject invalid inputs', async () => {
    const {driver, calls} = createDriverMock({});
    const rawFinder = {finderType: 'ByType', type: 'ElevatedButton'} as unknown as FinderInput;

    await assertVisible(driver, 'already-base64', 100);
    await assertVisible(driver, {getRawFinder: () => rawFinder as never}, 200);
    await assertNotVisible(driver, rawFinder, 300);
    await assertNotVisible(driver, {key: 'myKey'}, 400);
    await assertTappable(driver, {text: 'Submit'}, 500);
    await assertTappable(driver, {label: 'Help tooltip'}, 600);

    assert.equal(calls.length, 6);
    assert.equal(calls[0][1], 'already-base64');
    assert.deepEqual(JSON.parse(Buffer.from(calls[1][1] as string, 'base64').toString()), rawFinder);
    assert.deepEqual(JSON.parse(Buffer.from(calls[2][1] as string, 'base64').toString()), rawFinder);
    assert.deepEqual(JSON.parse(Buffer.from(calls[3][1] as string, 'base64url').toString()), {
      finderType: 'ByValueKey',
      keyValueString: 'myKey',
      keyValueType: 'String',
    });
    assert.deepEqual(JSON.parse(Buffer.from(calls[4][1] as string, 'base64url').toString()), {
      finderType: 'ByText',
      text: 'Submit',
    });
    assert.deepEqual(JSON.parse(Buffer.from(calls[5][1] as string, 'base64url').toString()), {
      finderType: 'ByTooltipMessage',
      text: 'Help tooltip',
    });

    for (const invalid of [null, undefined, 42, {}, {unknown: 'x'}]) {
      await assert.rejects(assertVisible(driver, invalid as never, 100), errors.InvalidArgumentError);
    }
  });
});
