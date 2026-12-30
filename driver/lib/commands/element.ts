import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {MAX_TIMER_MS} from './execute/scroll.js';
import {waitForTappable} from './execute/wait.js';

// Time for the app to answer, on top of the implicit wait. A web app that is still starting gets it too:
// keep it at 10 s or more, the time that a browser session without an implicit wait gives.
const REPLY_GRACE_MS = 10_000;

/**
 * Taps the widget. An implicit wait limits how long the app looks for the widget, and then how long the tap takes.
 * With frame sync on, the default, both include running animations: `flutter:setFrameSync` turns that off.
 * Without an implicit wait the command waits as long as the transport lets it.
 * @throws {FlutterCommandTimeoutError} The implicit wait was over before the widget was tappable or the tap was done.
 * @throws {errors.TimeoutError} The app did not answer.
 */
export const click = async function (this: FlutterDriverHost, el: string) {
  const [args, replyTimeout] = getImplicitWaitArgs(this);
  if (args) {
    // Flutter does not cancel a command that timed out: a tap would still land once the widget shows up.
    // A wait has nothing to land. The tap gets the whole implicit wait again: the less time it has,
    // the more likely it times out and lands late.
    await waitForTappable(this, el, args.timeout, replyTimeout);
  }
  return this._executeElementCommand('tap', el, args, replyTimeout);
};

/**
 * Returns the text of the widget. An implicit wait limits how long the app looks for the widget.
 * With frame sync on, the default, that includes running animations: `flutter:setFrameSync` turns that off.
 * @throws {FlutterCommandTimeoutError} The implicit wait was over before the text was read.
 * @throws {errors.TimeoutError} The app did not answer.
 */
export const getText = async function (this: FlutterDriverHost, el: string): Promise<string | null> {
  const response = await this._executeElementCommand(`get_text`, el, ...getImplicitWaitArgs(this));
  return response.text;
};

export const setValue = async function (this: FlutterDriverHost, text: string, el: string) {
  if (typeof text !== 'string') {
    throw new errors.InvalidArgumentError('setValue expects a string');
  }
  await this.click(el); // acquire focus
  // Flutter enters the text without a wait, so the implicit wait only sets the reply timeout.
  const [, replyTimeout] = getImplicitWaitArgs(this);
  await this._executeElementCommand('enter_text', '', {text}, replyTimeout);
};

export const clear = async function (this: FlutterDriverHost, el: string) {
  await this.setValue('', el);
};

/**
 * The implicit wait of the session as the arguments of a Flutter driver command, and the time to wait for its reply.
 * The default implicit wait of zero, or a disabled one, gives none: a Dart VM session then waits
 * for the widget with no limit, and a browser session for its default time.
 */
function getImplicitWaitArgs(driver: FlutterDriverHost): [args?: {timeout: number}, replyTimeout?: number] {
  const timeout = driver.implicitWaitMs;
  return typeof timeout === 'number' && timeout > 0
    ? [{timeout}, Math.min(timeout + REPLY_GRACE_MS, MAX_TIMER_MS)]
    : [];
}
