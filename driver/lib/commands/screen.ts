import type {FlutterDriver} from '../driver.js';
import type {IsolateSocket} from '../sessions/isolate_socket.js';

const ENGINE_FAILURE = /Could not capture image screenshot/;

export const getScreenshot = async function (this: FlutterDriver) {
  if (this.desktopChromium) {
    return this.desktopChromium.screenshot();
  }
  try {
    const response = (await (this.socket as IsolateSocket).call(`_flutter.screenshot`)) as any;
    return response.screenshot;
  } catch (e) {
    if (!ENGINE_FAILURE.test((e as Error)?.message ?? '')) {
      throw e;
    }
    // The engine requests a compressed image, which its Impeller renderer (the default) cannot produce.
    throw new Error(
      `The Dart VM could not capture the screenshot (Could not capture image screenshot). ` +
        `The Flutter engine cannot do it ` +
        `while Impeller is enabled (https://github.com/flutter/flutter/issues/170357). ` +
        `Take the screenshot in the NATIVE_APP context, or run the application with Impeller disabled ` +
        `(for example, with --enable-impeller=false).`,
      {cause: e},
    );
  }
};
