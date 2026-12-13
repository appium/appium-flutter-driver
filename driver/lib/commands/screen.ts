import type {FlutterDriver} from '../driver.js';
import type {IsolateSocket} from '../sessions/isolate_socket.js';

export const getScreenshot = async function (this: FlutterDriver) {
  if (this.desktopChromium) {
    return this.desktopChromium.screenshot();
  }
  const response = (await (this.socket as IsolateSocket).call(`_flutter.screenshot`)) as any;
  return response.screenshot;
};
