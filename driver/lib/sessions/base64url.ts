import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';

export const decode = (input: string | {[util.W3C_WEB_ELEMENT_IDENTIFIER]: string}): string => {
  const encoded = typeof input === 'string' ? input : input?.[util.W3C_WEB_ELEMENT_IDENTIFIER];
  if (typeof encoded !== 'string') {
    throw new errors.InvalidArgumentError('Expected a base64-encoded finder string or a W3C element reference');
  }
  return Buffer.from(encoded, 'base64').toString();
};
