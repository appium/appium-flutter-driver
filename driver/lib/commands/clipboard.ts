import {isUtf8} from 'node:buffer';

import {errors} from 'appium/driver.js';

import type {FlutterDriver} from '../driver.js';

export function validateClipboardContent(content: unknown, contentType: unknown = 'plaintext') {
  if (typeof content !== 'string') {
    throw new errors.InvalidArgumentError('Clipboard content must be a base64-encoded string');
  }
  if (content === '') {
    return;
  }
  const normalized = content.replace(/[ \t\r\n]/g, '');
  const bytes = Buffer.from(normalized, 'base64');
  const encoded = bytes.toString('base64');
  const expected = normalized.endsWith('=') ? encoded : encoded.replace(/=+$/, '');
  if (!normalized || normalized !== expected) {
    throw new errors.InvalidArgumentError('Invalid base64 clipboard content');
  }
  if (contentType === 'plaintext' && !isUtf8(bytes)) {
    throw new errors.InvalidArgumentError('Plaintext clipboard content must be valid UTF-8');
  }
}

export const setClipboard = async function (this: FlutterDriver, content: string, contentType?: string) {
  validateClipboardContent(content, contentType);
  // @ts-expect-error The two native drivers declare different content types.
  await this.proxydriver?.setClipboard(content, contentType);
};

export const getClipboard = async function (this: FlutterDriver, contentType?: string) {
  // @ts-expect-error The two native drivers declare different content types.
  return await this.proxydriver?.getClipboard(contentType);
};
