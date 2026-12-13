import {util} from '@appium/support';
import {errors} from 'appium/driver.js';

/**
 * Extracts the element id from a W3C or legacy JSONWP element object.
 * Prefers the W3C identifier over `ELEMENT`, and ignores non-string ids.
 */
export const extractElementId = (input: unknown): string | undefined => {
  if (!input || typeof input !== 'object') {
    return undefined;
  }
  const record = input as Record<string, unknown>;
  if (typeof record[util.W3C_WEB_ELEMENT_IDENTIFIER] === 'string') {
    return record[util.W3C_WEB_ELEMENT_IDENTIFIER];
  }
  if (typeof record.ELEMENT === 'string') {
    return record.ELEMENT;
  }
  return undefined;
};

export const decode = (input: string | {ELEMENT: string} | {[util.W3C_WEB_ELEMENT_IDENTIFIER]: string}): string => {
  let base64String: string;
  if (typeof input === 'string') {
    base64String = input;
  } else {
    const elementId = extractElementId(input);
    if (elementId !== undefined) {
      base64String = elementId;
    } else {
      throw new errors.InvalidArgumentError(
        `Input is expected to be a base64-encoded string or a valid element object. ` +
          `${JSON.stringify(input)} has been provided instead`,
      );
    }
  }
  return Buffer.from(base64String, `base64`).toString();
};
