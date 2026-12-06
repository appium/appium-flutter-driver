import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../driver.js';

export const getText = async function (this: FlutterDriver, el: string): Promise<string | null> {
  const response = await this.executeElementCommand(`get_text`, el);
  return response.text;
};

export const setValue = async function (this: FlutterDriver, textInput: string | [string], el: string) {
  let text: string;
  if (textInput instanceof Array) {
    text = textInput.reduce((previousValue, currentValue) => `${previousValue}${currentValue}`);
  } else if (typeof textInput === `string`) {
    text = textInput;
  } else {
    throw new errors.InvalidArgumentError(`Invalid textInput: ${textInput}`);
  }
  await this.click(el); // acquire focus
  await this.executeElementCommand('enter_text', '', {text});
};

export const clear = async function (this: FlutterDriver, el: string) {
  await this.setValue([``], el);
};
