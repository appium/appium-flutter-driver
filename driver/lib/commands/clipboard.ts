import type {FlutterDriverHost} from '../driver-host.js';
import {prepareClipboardContent} from '../sessions/clipboard-content.js';

export const setClipboard = async function (this: FlutterDriverHost, content: string, contentType?: string) {
  if (this._transport?.clipboard) {
    return this._transport.clipboard(contentType, content);
  }
  const encoded = prepareClipboardContent(content, contentType);
  await this._proxydriver?.setClipboard(encoded, contentType);
};

export const getClipboard = async function (this: FlutterDriverHost, contentType?: string) {
  if (this._transport?.clipboard) {
    return this._transport.clipboard(contentType);
  }
  return await this._proxydriver?.getClipboard(contentType);
};
