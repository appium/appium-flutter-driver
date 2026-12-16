import type {FlutterDriverHost} from '../driver-host.js';
import type {IsolateSocket} from '../sessions/isolate_socket.js';

// ScreenshotFormat.png of flutter_driver
const PNG_FORMAT = '4';

export const getScreenshot = async function (this: FlutterDriverHost) {
  if (this._desktopChromium) {
    return this._desktopChromium.screenshot();
  }
  const socket = this._socket as IsolateSocket;
  try {
    // The driver extension renders the layer tree in the framework. The engine's `_flutter.screenshot`
    // below cannot do it with Impeller, the default renderer (https://github.com/flutter/flutter/issues/170357).
    const {isError, response} = await socket.executeSocketCommand({command: 'screenshot', format: PNG_FORMAT});
    if (!isError && response?.data) {
      return response.data;
    }
    this.log.debug(`The Flutter driver screenshot command failed: ${JSON.stringify(response)}`);
  } catch (e) {
    this.log.debug(`The Flutter driver screenshot command failed: ${(e as Error).message}`);
  }
  // Flutter 3.10–3.27 lack the driver extension screenshot command.
  const response = (await socket.call(`_flutter.screenshot`)) as any;
  return response.screenshot;
};
