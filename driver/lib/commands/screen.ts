import type {FlutterDriverHost} from '../driver-host.js';
import {getTransport} from './flutter-driver.js';

/** Takes a screenshot of the app, as base64 PNG. */
export const getScreenshot = async function (this: FlutterDriverHost) {
  return await getTransport(this).screenshot();
};
