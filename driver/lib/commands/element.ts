import {errors} from 'appium/driver.js';

import type {FlutterDriverHost} from '../driver-host.js';

export const click = async function (this: FlutterDriverHost, el: string) {
  return this._executeElementCommand('tap', el);
};

export const getText = async function (this: FlutterDriverHost, el: string): Promise<string | null> {
  const response = await this._executeElementCommand(`get_text`, el);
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
