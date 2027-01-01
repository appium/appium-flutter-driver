/** The reply of the Flutter driver extension to a command. */
export interface DriverReply {
  isError?: boolean;
  response?: any;
}

/** The part of the Dart VM Service that the VM commands use. */
export interface VmService {
  /** True while connected or recovering. Commands may still fail during recovery.
   * False after detachment, disposal or exhaustion of all reconnect attempts. */
  readonly isAttached: boolean;
  /** The isolate that serves the Flutter driver extension. */
  isolateId: string | number;
  /** Calls a VM Service method. */
  call(method: string, params?: object, replyTimeout?: number): Promise<any>;
  /** Fetches the VM metadata. */
  getVM(): Promise<any>;
  /** Fetches the metadata of an isolate. */
  getIsolate(isolateId: string | number): Promise<any>;
}

/**
 * A scroll until a widget is visible or tappable, as the transport sees it.
 * The command layer owns the validation and the deadline; a transport owns only how it polls and drags,
 * and uses the members that it needs.
 */
export interface ScrollUntilRequest {
  /** The finder condition to wait for. */
  command: 'waitFor' | 'waitForTappable';
  /** The finder of the widget to scroll to. */
  item: string;
  /** The validated drag gesture, with the defaults applied. */
  gesture: {dx: number; dy: number; durationMilliseconds: number; frequency?: number};
  /** The milliseconds left until the timeout; undefined without a timeout. Throws when it has passed. */
  remainingMs(): number | undefined;
  /** Bounds the wait for a reply to the time left. */
  waitForReply<T>(operation: Promise<T>, ms?: number): Promise<T>;
  /** Waits for the widget. */
  wait(timeout?: number, replyTimeout?: number | null): Promise<unknown>;
  /** Drags the scrollable by the gesture. */
  drag(timeout?: number): Promise<unknown>;
  /** The center of the scrollable. */
  centerOf(timeout?: number): Promise<{dx: number; dy: number}>;
  /** Scrolls the widget into view, which is the last step. */
  intoView(timeout?: number, replyTimeout?: number | null): Promise<unknown>;
}

/** How Flutter driver commands reach the app: through the Dart VM Service, or through a browser. */
export interface FlutterTransport {
  /** The Dart VM Service of the transport; null when the app has none (a browser). */
  readonly vm: VmService | null;
  /**
   * Sends a Flutter driver command and returns the reply of the extension.
   * @param replyTimeout How long to wait for the reply; null waits as long as the command's own timeout.
   * A browser gives an app that is still starting this long too, if the command's own timeout is shorter.
   */
  send(command: {command: string; [key: string]: unknown}, replyTimeout?: number | null): Promise<DriverReply>;
  /** Takes a screenshot of the app, as base64 PNG. */
  screenshot(): Promise<string>;
  /** Collects the garbage of the app. */
  forceGC(): Promise<void>;
  /** Scrolls until a widget is visible or tappable. */
  scrollUntil(request: ScrollUntilRequest): Promise<unknown>;
  /** The clipboard of the app, when the transport has one; reads without `content`. */
  clipboard?(contentType?: string, content?: string): Promise<unknown>;
}
