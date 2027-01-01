import {setTimeout as delay} from 'node:timers/promises';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';
import {waitForCondition} from 'asyncbox';

import {prepareClipboardContent} from '../sessions/clipboard-content.js';
import {FlutterCommandTimeoutError} from '../util/index.js';

const DEFAULT_BROWSER_TIMEOUT_MS = 10_000;
const BROWSER_REPLY_GRACE_MS = 500;

// Flutter publishes all replies to one slot. If a command times out, only start
// another once the late reply arrives or navigation creates a new document.
const START_COMMAND = `
  if (typeof window.$flutterDriver !== 'function') return false;
  if (window.__appiumFlutterPending && window.$flutterDriverResult == null) {
    throw new Error('A previous Flutter command is pending. Reload the page to recover.');
  }
  window.__appiumFlutterPending = true;
  window.$flutterDriverResult = null;
  window.$flutterDriver(arguments[0]);
  return true;
`;

export class DesktopChromium {
  private readonly driver: Chromedriver;

  /**
   * @param port Port for the browser driver server.
   * @param browserName Browser to automate.
   * @param allowUnverifiedExecutable Skip SHA-256 verification of ChromeDriver or Edge WebDriver
   * only when the Appium server enables `chromedriver_allow_any_executable`.
   */
  constructor(
    port?: number,
    private readonly browserName: 'chrome' | 'MicrosoftEdge' = 'chrome',
    allowUnverifiedExecutable = false,
  ) {
    const executable =
      browserName === 'MicrosoftEdge' ? process.env.MSEDGEDRIVER_EXECUTABLE : process.env.CHROMEDRIVER_EXECUTABLE;
    if (browserName === 'MicrosoftEdge' && !executable) {
      throw new errors.SessionNotCreatedError(
        'Set MSEDGEDRIVER_EXECUTABLE to a matching Microsoft Edge WebDriver executable',
      );
    }
    this.driver = new Chromedriver({
      port: port?.toString(),
      executable,
      allowUnverifiedExecutable,
    });
  }

  async start(headless = false, clipboardOrigin?: string): Promise<Record<string, unknown>> {
    if (clipboardOrigin !== undefined) {
      const url = URL.canParse(clipboardOrigin) ? new URL(clipboardOrigin) : undefined;
      if (!url || !['https:', 'http:'].includes(url.protocol) || url.origin !== clipboardOrigin) {
        throw new errors.InvalidArgumentError('clipboardOrigin must be an HTTP(S) origin without a path');
      }
    }
    const caps = await this.driver.start({
      browserName: this.browserName,
      [this.browserName === 'MicrosoftEdge' ? 'ms:edgeOptions' : 'goog:chromeOptions']: {
        args: headless ? ['--headless=new'] : [],
      },
    });
    if (clipboardOrigin !== undefined) {
      for (const name of ['clipboard-read', 'clipboard-write']) {
        await this.cdp('Browser.setPermission', {origin: clipboardOrigin, permission: {name}, setting: 'granted'});
      }
    }
    return caps;
  }

  stop() {
    return this.driver.stop();
  }

  navigate(url: string) {
    return this.driver.sendCommand('/url', 'POST', {url});
  }

  private runScript(script: string, args: string[] = []) {
    return this.driver.sendCommand('/execute/sync', 'POST', {script, args});
  }

  async getOrientation() {
    const type = await this.runScript('return screen.orientation.type');
    return String(type).startsWith('portrait') ? 'PORTRAIT' : 'LANDSCAPE';
  }

  private cdp(cmd: string, params: Record<string, unknown>) {
    const vendor = this.browserName === 'MicrosoftEdge' ? 'ms' : 'goog';
    return this.driver.sendCommand(`/${vendor}/cdp/execute`, 'POST', {cmd, params});
  }

  collectGarbage() {
    return this.cdp('HeapProfiler.collectGarbage', {});
  }

  // Respect the active page's clipboard permission, including headless sessions
  // where a permission prompt could otherwise block the command indefinitely.
  async clipboard(contentType = 'plaintext', content?: string) {
    if (contentType !== 'plaintext') {
      throw new errors.UnsupportedOperationError('Desktop browser clipboard supports plaintext only');
    }
    const permission = content === undefined ? 'clipboard-read' : 'clipboard-write';
    const granted = await this.runScript(
      "return navigator.clipboard && navigator.permissions.query({name: arguments[0]}).then(p => p.state === 'granted')",
      [permission],
    );
    if (!granted) {
      throw new errors.UnsupportedOperationError(`The active browser page requires the ${permission} permission`);
    }
    if (content !== undefined) {
      const text = prepareClipboardContent(content, contentType, true);
      await this.runScript('return navigator.clipboard.writeText(arguments[0])', [text]);
      return;
    }
    const text = await this.runScript('return navigator.clipboard.readText()');
    return Buffer.from(String(text), 'utf8').toString('base64');
  }

  screenshot() {
    return this.driver.sendCommand('/screenshot', 'GET');
  }

  back() {
    return this.driver.sendCommand('/back', 'POST', {});
  }

  viewportSize() {
    return this.runScript('return [window.innerWidth, window.innerHeight]');
  }

  performActions(actions: object[]) {
    return this.driver.sendCommand('/actions', 'POST', {actions});
  }

  releaseActions() {
    return this.driver.sendCommand('/actions', 'DELETE');
  }

  private async startFlutterCommand(payload: string, timeout: number) {
    await waitForCondition(() => this.runScript(START_COMMAND, [payload]), {
      waitMs: timeout,
      intervalMs: 100,
      error: new errors.TimeoutError(
        'Flutter web driver extension unavailable. Call enableFlutterDriverExtension() before runApp().',
      ),
    });
  }

  async execute(
    command: Record<string, any>,
    whilePending?: (remainingMs: number) => Promise<void>,
    replyTimeout?: number | null,
  ) {
    const {timeout, startupMs, replyGraceMs} = resolveBrowserTimeouts(command.timeout, replyTimeout);
    // Flutter web decodes the entire message as Map<String, String>.
    const params = Object.entries({...command, timeout: timeout ?? undefined}).filter(
      ([, value]) => value !== undefined,
    );
    const payload = JSON.stringify(Object.fromEntries(params.map(([key, value]) => [key, String(value)])));

    await this.startFlutterCommand(payload, startupMs);
    const result = await this.waitForReply(command.command, timeout, replyGraceMs, whilePending);
    const reply = JSON.parse(result) as {isError: boolean; response: any};
    if (reply.isError) {
      FlutterCommandTimeoutError.throwIfTimeout(command.command, reply.response);
    }
    return reply;
  }

  private async waitForReply(
    command: string,
    timeout: number | null,
    replyGraceMs: number,
    whilePending?: (remainingMs: number) => Promise<void>,
  ): Promise<string> {
    const commandDeadline = performance.now() + (timeout ?? Infinity);
    // Allow Flutter to report its timeout, but stop gestures when the command expires.
    const replyDeadline = commandDeadline + replyGraceMs;
    while (true) {
      const result = await this.runScript('return window.$flutterDriverResult');
      if (typeof result === 'string') {
        return result;
      }
      const now = performance.now();
      if (now >= replyDeadline) {
        throw new errors.TimeoutError(`Flutter ${command} timed out after ${timeout} ms`);
      }
      if (now < commandDeadline) {
        await whilePending?.(commandDeadline - now);
      }
      await delay(Math.min(100, Math.max(0, replyDeadline - performance.now())));
    }
  }
}

function resolveBrowserTimeouts(commandTimeout: unknown, replyTimeout?: number | null) {
  // An explicit null disables the browser default for unbounded scroll waits.
  const fallback = replyTimeout === undefined ? DEFAULT_BROWSER_TIMEOUT_MS : replyTimeout;
  const raw = commandTimeout ?? fallback;
  // Command extensions can use Flutter's string wire format.
  const timeout = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  if (timeout !== null && (typeof timeout !== 'number' || !Number.isSafeInteger(timeout) || timeout < 0)) {
    throw new errors.InvalidArgumentError('Flutter timeout must be a non-negative integer in milliseconds');
  }
  return {
    timeout,
    // Startup has its own budget, even when the command waits indefinitely.
    startupMs: Math.max(timeout ?? DEFAULT_BROWSER_TIMEOUT_MS, replyTimeout ?? 0),
    replyGraceMs: commandTimeout != null ? BROWSER_REPLY_GRACE_MS : 0,
  };
}
