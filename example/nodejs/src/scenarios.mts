// Scenarios shared by every target of example/flutter_test_app (web, native desktop, Android, iOS).
// Each function exercises one area through a webdriverio session in the FLUTTER context.
import assert from 'node:assert/strict';
import type {TestContext, TestOptions} from 'node:test';

import {byText, byType, byValueKey} from 'appium-flutter-finder';
import type {Browser} from 'webdriverio';

const STEP_TIMEOUT_MS = 90_000;

class StepTimeout extends Error {}

/**
 * Subtests with a time limit. A step that times out ends the session, which cancels its pending
 * requests, and the remaining steps are skipped, so a late reply cannot affect a later check.
 * Close the session with `step.close()`.
 */
export function steps(t: TestContext, driver: Browser, timeout = STEP_TIMEOUT_MS) {
  type Body = () => Promise<unknown>;
  let ended = false;
  // Requests after the session creation must not outlive a step either
  driver.options.connectionRetryTimeout = timeout;
  const close = async () => {
    if (!ended) {
      ended = true;
      await driver.deleteSession();
    }
  };
  const limited = (body: Body): Body => async () => {
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new StepTimeout(`The step timed out after ${timeout} ms`)), timeout);
    });
    try {
      return await Promise.race([body(), expired]);
    } catch (error) {
      if (error instanceof StepTimeout) {
        void close().catch(() => {});
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
  const step = (name: string, optionsOrBody: TestOptions | Body, body?: Body) => {
    const [options, run] = typeof optionsOrBody === 'function' ? [{}, optionsOrBody] : [optionsOrBody, body as Body];
    return ended
      ? t.test(name, {skip: 'an earlier step timed out'}, async () => {})
      : t.test(name, options, limited(run));
  };
  return Object.assign(step, {close});
}

export const keys = {
  button: byValueKey('increment'),
  count: byValueKey('count'),
  field: byValueKey('field'),
  list: byValueKey('list'),
  submitted: byValueKey('submitted'),
};

const editableText = byType('EditableText');

/** Waits for the app, then taps and long-presses the counter button. */
export async function finderAndGestures(driver: Browser, {verifyLongPress = true} = {}) {
  const {button, count} = keys;
  assert.equal(await driver.getElementText(count), '0');
  await driver.execute('flutter:assertVisible', {text: '0'});
  await driver.execute('flutter:assertTappable', {key: 'increment'});
  assert.equal(await driver.execute('flutter:waitForTappable', button, 5000), button);
  await driver.elementClick(button);
  const previousCount = byText('0');
  assert.equal(await driver.execute('flutter:waitForAbsent', previousCount, 5000), previousCount);
  await driver.execute('flutter:assertNotVisible', previousCount);
  assert.equal(await driver.getElementText(count), '1');
  await driver.execute('flutter:clickElement', button);
  assert.equal(await driver.getElementText(count), '2');
  await driver.execute('flutter:longTap', button, {durationMilliseconds: 600, frequency: 30});
  if (verifyLongPress) {
    await driver.execute('flutter:assertVisible', {text: 'Long pressed'});
    assert.equal(await driver.getElementText(count), '2');
  }
}

/** Health, synchronization and the application data channel. */
export async function healthAndData(driver: Browser) {
  assert.equal(await driver.execute('flutter:checkHealth'), 'ok');
  await driver.execute('flutter:forceGC');
  for (const enabled of [false, true]) {
    const reply = await driver.execute('flutter:setFrameSync', enabled, 2000);
    assert.equal(reply.isError, false);
  }
  await driver.execute('flutter:waitForCondition', 'NoTransientCallbacksCondition');
  await driver.execute('flutter:waitForFirstFrame');
  const message = 'data: "こんにちは"';
  const reply = await driver.execute('flutter:requestData', message);
  assert.equal(reply.response.message, message);
}

/** Geometry, render trees, diagnostics and semantics ids. */
export async function geometry(driver: Browser) {
  const {button, count} = keys;
  const center = await driver.execute('flutter:getOffset', button, {offsetType: 'center'});
  assert.ok(center.dx > 0 && center.dy > 0);
  assert.deepEqual(await driver.execute('flutter:getCenter', button), center);
  for (const corner of ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']) {
    const point = await driver.execute('flutter:get' + corner, button);
    assert.ok(Number.isFinite(point.dx) && Number.isFinite(point.dy));
  }
  assert.match(await driver.execute('flutter:getLayerTree'), /Layer/);
  assert.match(await driver.execute('flutter:getRenderTree'), /Render/);
  for (const command of ['getWidgetDiagnostics', 'getRenderObjectDiagnostics']) {
    const result = await driver.execute('flutter:' + command, count, {subtreeDepth: 1, includeProperties: false});
    assert.ok(result.description);
  }
  await driver.execute('flutter:setSemantics', true);
  try {
    assert.ok(Number.isInteger(await driver.execute('flutter:getSemanticsId', button)));
  } finally {
    await driver.execute('flutter:setSemantics', false);
  }
}

export async function screenshot(driver: Browser) {
  const png = Buffer.from(await driver.takeScreenshot(), 'base64');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
}

/** Types into the text field, clears it and submits through the text input action. */
export async function textEntry(driver: Browser) {
  const {field, submitted} = keys;
  await driver.elementSendKeys(field, 'initial');
  assert.equal(await driver.getElementText(editableText), 'initial');
  await driver.elementClear(field);
  assert.equal(await driver.getElementText(editableText), '');
  await driver.execute('flutter:enterText', 'submitted');
  await driver.waitUntil(async () => (await driver.getElementText(editableText)) === 'submitted');
  await driver.execute('flutter:sendTextInputAction', 'done');
  await driver.waitUntil(async () => (await driver.getElementText(submitted)) === 'submitted');
}

export interface ScrollOptions {
  dyScroll: number;
  durationMilliseconds: number;
  waitTimeoutMilliseconds: number;
  intoViewTimeout?: number;
}

export async function scrollList(driver: Browser) {
  await driver.execute('flutter:scroll', keys.list, {dx: 0, dy: -100, durationMilliseconds: 150});
}

/** Scrolls the lazy list until the item is visible (or tappable), then brings it into view. */
export async function scrollUntil(
  driver: Browser,
  command: 'scrollUntilVisible' | 'scrollUntilTapable',
  label: string,
  {intoViewTimeout, ...scroll}: ScrollOptions,
) {
  const item = byText(label);
  await driver.execute('flutter:' + command, keys.list, {item, dxScroll: 0, ...scroll});
  await driver.execute('flutter:scrollIntoView', item, {
    alignment: 0.5,
    ...(intoViewTimeout === undefined ? {} : {timeout: intoViewTimeout}),
  });
  await driver.execute('flutter:assertTappable', item);
}

/** Scrolls until lazy list items become visible and tappable. */
export async function scrolling(driver: Browser, options: ScrollOptions) {
  await scrollList(driver);
  await scrollUntil(driver, 'scrollUntilVisible', 'Item 15', options);
  await scrollUntil(driver, 'scrollUntilTapable', 'Item 35', options);
}

/** The command extensions registered in example/dart. */
export async function commandExtensions(driver: Browser) {
  const {count} = keys;
  const text = await driver.execute('flutter:getTextWithCommandExtension', {findBy: count});
  assert.deepEqual(text.response, {success: true, text: await driver.getElementText(count)});
  const custom = await driver.execute('flutter:customCommandExtension', {
    command: 'getTextWithCommandExtension',
    args: {findBy: count},
  });
  assert.deepEqual(custom, text.response);
  const drag = await driver.execute('flutter:dragAndDropWithCommandExtension', {
    startX: '50',
    startY: '250',
    endX: '50',
    endY: '200',
    duration: '100',
  });
  assert.equal(drag.response.success, true);
}
