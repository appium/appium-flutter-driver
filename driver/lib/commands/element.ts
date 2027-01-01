import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {MAX_TIMER_MS} from '../util/index.js';
import {waitForTappable} from './execute/wait.js';

// Time for the app to answer, on top of the implicit wait. A web app that is still starting gets it too:
// keep it at 10 s or more, the time that a browser session without an implicit wait gives.
const REPLY_GRACE_MS = 10_000;

/**
 * Taps the widget. An implicit wait limits both the wait for the widget and the tap, including running animations.
 * @throws {FlutterCommandTimeoutError} The implicit wait was over before the widget was tappable or the tap was done.
 * @throws {errors.TimeoutError} The app did not answer.
 */
export const click = async function (this: FlutterDriverHost, el: string) {
  const {args, replyTimeout} = getImplicitWait(this);
  if (args) {
    // Flutter does not cancel a command that timed out: a tap would still land once the widget shows up.
    // A wait has nothing to land. The tap gets the whole implicit wait again: the less time it has,
    // the more likely it times out and lands late.
    await waitForTappable(this, el, args.timeout, replyTimeout);
  }
  return this._executeElementCommand('tap', el, args, replyTimeout);
};

/**
 * Returns the text of the widget. An implicit wait limits the wait for the widget, including running animations.
 * @throws {FlutterCommandTimeoutError} The implicit wait was over before the text was read.
 * @throws {errors.TimeoutError} The app did not answer.
 */
export const getText = async function (this: FlutterDriverHost, el: string): Promise<string | null> {
  const {args, replyTimeout} = getImplicitWait(this);
  const response = await this._executeElementCommand(`get_text`, el, args, replyTimeout);
  return response.text;
};

/**
 * Taps the widget to focus it, then replaces its text. An implicit wait limits the tap as in `click`.
 * @throws {FlutterCommandTimeoutError} The implicit wait was over before the widget was tappable or the tap was done.
 * @throws {errors.TimeoutError} The app did not answer. If it was busy, the text can still go in later.
 */
export const setValue = async function (this: FlutterDriverHost, text: string, el: string) {
  if (typeof text !== 'string') {
    throw new errors.InvalidArgumentError('setValue expects a string');
  }
  await this.click(el); // acquire focus
  // Flutter enters the text without a wait, so the implicit wait only sets the reply timeout.
  const {replyTimeout} = getImplicitWait(this);
  await this._executeElementCommand('enter_text', '', {text}, replyTimeout);
};

/** Clears the text of the widget. It fails in the same cases as `setValue`. */
export const clear = async function (this: FlutterDriverHost, el: string) {
  await this.setValue('', el);
};

/**
 * Returns the command arguments and the reply timeout for the implicit wait of the session.
 * Both are undefined without an implicit wait, so the transport uses its own limits.
 */
function getImplicitWait({implicitWaitMs}: FlutterDriverHost): {args?: {timeout: number}; replyTimeout?: number} {
  if (!implicitWaitMs || implicitWaitMs < 0) {
    return {};
  }
  return {
    args: {timeout: implicitWaitMs},
    replyTimeout: Math.min(implicitWaitMs + REPLY_GRACE_MS, MAX_TIMER_MS),
  };
}
