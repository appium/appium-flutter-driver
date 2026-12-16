import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../driver.js';

export const click = async function (this: FlutterDriver, el: string) {
  return this.executeElementCommand('tap', el);
};

export const getText = async function (this: FlutterDriver, el: string): Promise<string | null> {
  const response = await this.executeElementCommand(`get_text`, el);
  return response.text;
};

export const setValue = async function (this: FlutterDriver, text: string, el: string) {
  if (typeof text !== 'string') {
    throw new errors.InvalidArgumentError('setValue expects a string');
  }
  await this.click(el); // acquire focus
  await this.executeElementCommand('enter_text', '', {text});
};

export const clear = async function (this: FlutterDriver, el: string) {
  await this.setValue('', el);
};
