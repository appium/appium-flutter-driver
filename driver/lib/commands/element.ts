import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';
import {waitForTappable} from './execute/wait.js';

/**
 * Taps the widget. An implicit wait limits how long the app looks for the widget.
 * Without one the command waits as long as the transport lets it.
 * @throws {FlutterCommandTimeoutError} The widget was not tappable when the implicit wait was over.
 */
export const click = async function (this: FlutterDriverHost, el: string) {
  const timeout = getImplicitWaitTimeout(this);
  if (timeout) {
    // Flutter does not cancel a command that timed out: a tap would still land once the widget shows up.
    // A wait has nothing to land, so the implicit wait is spent here.
    await waitForTappable(this, el, timeout.timeout);
  }
  return this._executeElementCommand('tap', el, timeout);
};

/**
 * Returns the text of the widget. An implicit wait limits how long the app looks for the widget.
 * @throws {FlutterCommandTimeoutError} The widget was not found when the implicit wait was over.
 */
export const getText = async function (this: FlutterDriverHost, el: string): Promise<string | null> {
  const response = await this._executeElementCommand(`get_text`, el, getImplicitWaitTimeout(this));
  return response.text;
};

export const setValue = async function (this: FlutterDriverHost, text: string, el: string) {
  if (typeof text !== 'string') {
    throw new errors.InvalidArgumentError('setValue expects a string');
  }
  await this.click(el); // acquire focus
  await this._executeElementCommand('enter_text', '', {text});
};

export const clear = async function (this: FlutterDriverHost, el: string) {
  await this.setValue('', el);
};

/**
 * The implicit wait of the session as the timeout of a Flutter driver command.
 * The default implicit wait of zero, or a disabled one, gives none: a Dart VM session then waits
 * for the widget with no limit, and a browser session for its default time.
 */
function getImplicitWaitTimeout(driver: FlutterDriverHost): {timeout: number} | undefined {
  const timeout = driver.implicitWaitMs;
  return typeof timeout === 'number' && timeout > 0 ? {timeout} : undefined;
}
