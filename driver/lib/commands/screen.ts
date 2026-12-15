import type {FlutterDriver} from '../driver.js';
import type {IsolateSocket} from '../sessions/isolate_socket.js';

export const getScreenshot = async function (this: FlutterDriver) {
  if (this.desktopChromium) {
    return this.desktopChromium.screenshot();
  }
  try {
    const response = (await (this.socket as IsolateSocket).call(`_flutter.screenshot`)) as any;
    return response.screenshot;
  } catch (e) {
    // The engine answers "Could not capture image screenshot." on some renderers (e.g. Impeller)
    if (!this.proxydriver) {
      throw e;
    }
    this.log.warn(`_flutter.screenshot failed (${(e as Error).message}); using the native screenshot instead`);
    return await this.proxydriver.getScreenshot();
  }
};
