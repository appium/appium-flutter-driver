import {errors} from 'appium/driver.js';

import {
  DriverCommandTimeoutError,
  FlutterConnectTimeoutError,
  VmRequestTimeoutError,
  AppProcessMismatchError,
  DriverCommandError,
  DriverExtensionNotFoundError,
  VmConnectError,
  VmConnectionClosedError,
  VmRpcError,
} from './errors.js';

/** Maps the plugin's own errors to W3C errors; anything else is returned as it is. */
export function toW3cError(err: unknown): unknown {
  if (
    err instanceof DriverCommandTimeoutError ||
    err instanceof VmRequestTimeoutError ||
    err instanceof FlutterConnectTimeoutError
  ) {
    return new errors.TimeoutError(err.message);
  }
  if (
    err instanceof DriverCommandError ||
    err instanceof VmRpcError ||
    err instanceof VmConnectError ||
    err instanceof VmConnectionClosedError ||
    err instanceof DriverExtensionNotFoundError ||
    err instanceof AppProcessMismatchError
  ) {
    return new errors.UnknownError(err.message);
  }
  return err;
}
