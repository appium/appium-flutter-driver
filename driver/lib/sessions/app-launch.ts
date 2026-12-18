import type {FlutterDriverHost} from '../driver-host.js';
import {reConnectFlutterDriver} from './session.js';

/** Preserve VM service logs emitted during launch, optionally reusing a running app's URL. */
export async function reconnectAfterAppLaunch<T>(
  this: FlutterDriverHost,
  launchFn: () => Promise<T>,
  allowExistingSession = false,
) {
  const previousMatch = this._platformSession?.logMonitor?.lastMatch ?? null;
  this._platformSession?.logMonitor?.reset();
  const result = await launchFn();
  const monitor = this._platformSession?.logMonitor;
  if (allowExistingSession && monitor && !monitor.lastMatch && previousMatch) {
    monitor.restoreLastMatch(previousMatch);
    try {
      await reConnectFlutterDriver.bind(this)(this._internalCaps, false);
      return result;
    } catch (e) {
      this.log.debug(
        `Previous Dart VM Service URL is no longer reachable after app activation (${(e as Error).message}); ` +
          `waiting for a new Dart VM Service URL in device logs`,
      );
      if (monitor.lastMatch === previousMatch) {
        monitor.clearlastMatch();
      }
    }
  }
  await reConnectFlutterDriver.bind(this)(this._internalCaps, false);
  return result;
}
