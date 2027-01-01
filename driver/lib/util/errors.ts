import {errors} from 'appium/driver.js';

/**
 * Error thrown when an invoked Flutter driver command times out waiting for its condition.
 * Distinguishes condition wait timeouts from transport or missing-extension timeouts.
 */
export class FlutterCommandTimeoutError extends errors.TimeoutError {
  /** Flutter reports timeouts by message prefix, with no error code. Only inspect error replies. */
  static throwIfTimeout(command: string, response: unknown): void {
    if (typeof response === 'string' && response.startsWith(`Timeout while executing ${command}:`)) {
      throw new FlutterCommandTimeoutError(response);
    }
  }
}
