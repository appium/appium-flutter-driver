/** The Dart VM service connection could not be opened. */
export class VmConnectError extends Error {
  constructor(host: string, reason?: string) {
    super(`Cannot connect to the Dart VM service at ${host}${reason ? `: ${reason}` : ''}`);
    this.name = 'VmConnectError';
  }
}

/** The app did not become reachable through the Dart VM service in time. */
export class FlutterConnectTimeoutError extends Error {
  constructor(timeoutMs: number, lastError?: Error) {
    super(
      `Could not connect to the Flutter app within ${timeoutMs} ms${lastError ? `: ${lastError.message}` : ''}. ` +
        `Is it a debug or profile build, started by this session?`,
    );
    this.name = 'FlutterConnectTimeoutError';
  }
}

/** The Dart VM service belongs to another process than the app under test. */
export class AppProcessMismatchError extends Error {
  constructor(appId: string, vmPid: number, appPids: number[]) {
    super(
      `The Dart VM service is served by process ${vmPid}, but ${appId} runs as ${appPids.join(', ') || 'no process'}`,
    );
    this.name = 'AppProcessMismatchError';
  }
}

/** The connection dropped before a request got its reply, or a request was made while it was down. */
export class VmConnectionClosedError extends Error {
  constructor(details = '') {
    super(`The Dart VM connection is closed${details}`);
    this.name = 'VmConnectionClosedError';
  }
}

/** A VM service request got no reply in time. */
export class VmRequestTimeoutError extends Error {
  constructor(method: string, timeoutMs: number) {
    super(`No Dart VM reply to ${method} within ${timeoutMs} ms`);
    this.name = 'VmRequestTimeoutError';
  }
}

/** The VM service answered a request with a JSON-RPC error. */
export class VmRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'VmRpcError';
  }
}

/** No isolate has the Flutter driver extension. */
export class DriverExtensionNotFoundError extends Error {
  constructor(isolateId?: string) {
    super(
      isolateId
        ? `"ext.flutter.driver" is not found in the isolate ${isolateId}`
        : `"ext.flutter.driver" is not found in any Dart isolate. Is the app a debug or profile build ` +
            `that calls enableFlutterDriverExtension()?`,
    );
    this.name = 'DriverExtensionNotFoundError';
  }
}

/** The Flutter driver extension reported a failure for a command. */
export class DriverCommandError extends Error {
  constructor(
    readonly command: string,
    readonly response: unknown,
  ) {
    super(`Cannot execute command ${command}, server response ${JSON.stringify(response)}`);
    this.name = 'DriverCommandError';
  }
}

/** The Flutter driver extension gave up waiting for a command's condition. */
export class DriverCommandTimeoutError extends DriverCommandError {
  constructor(command: string, response: string) {
    super(command, response);
    this.message = response;
    this.name = 'DriverCommandTimeoutError';
  }
}
