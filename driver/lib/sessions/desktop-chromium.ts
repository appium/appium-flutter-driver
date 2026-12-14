import {setTimeout as delay} from 'node:timers/promises';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';

import {prepareClipboardContent} from '../commands/clipboard.js';
import {FlutterCommandTimeoutError} from './errors.js';

const DEFAULT_BROWSER_TIMEOUT_MS = 10000;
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

  constructor(
    port?: number,
    private readonly browserName: 'chrome' | 'MicrosoftEdge' = 'chrome',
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

  async execute(
    command: Record<string, any>,
    whilePending?: (remainingMs: number) => Promise<void>,
    defaultTimeout: number | null = DEFAULT_BROWSER_TIMEOUT_MS,
  ) {
    // A CommandExtension can supply the Flutter wire format, including a string timeout.
    const rawTimeout = command.timeout ?? defaultTimeout;
    const timeout = typeof rawTimeout === 'string' && /^\d+$/.test(rawTimeout) ? Number(rawTimeout) : rawTimeout;
    if (timeout !== null && (!Number.isSafeInteger(timeout) || timeout < 0)) {
      throw new errors.InvalidArgumentError('Flutter timeout must be a non-negative integer in milliseconds');
    }
    // Flutter web decodes the entire message as Map<String, String>.
    const params = Object.entries({...command, timeout: timeout ?? undefined}).filter(
      ([, value]) => value !== undefined,
    );
    const payload = JSON.stringify(Object.fromEntries(params.map(([key, value]) => [key, String(value)])));
    const startTime = Date.now();
    const replyGraceMs = command.timeout != null ? BROWSER_REPLY_GRACE_MS : 0;
    const extensionDeadline = startTime + (timeout ?? DEFAULT_BROWSER_TIMEOUT_MS);
    let commandDeadline = timeout === null ? Infinity : startTime + timeout;
    let replyDeadline = timeout === null ? Infinity : commandDeadline + replyGraceMs;
    let started = false;
    while (true) {
      if (!started) {
        started = Boolean(await this.runScript(START_COMMAND, [payload]));
        if (started && timeout !== null) {
          const startedAt = Date.now();
          commandDeadline = startedAt + timeout;
          replyDeadline = commandDeadline + replyGraceMs;
        }
      }
      if (started) {
        const result = await this.runScript('return window.$flutterDriverResult');
        if (typeof result === 'string') {
          const reply = JSON.parse(result) as {isError: boolean; response: any};
          if (
            reply.isError &&
            typeof reply.response === 'string' &&
            reply.response.startsWith(`Timeout while executing ${command.command}:`)
          ) {
            throw new FlutterCommandTimeoutError(reply.response);
          }
          return reply;
        }
        const remainingReplyMs = replyDeadline - Date.now();
        if (remainingReplyMs <= 0) {
          break;
        }
        const remainingCommandMs = commandDeadline - Date.now();
        if (remainingCommandMs > 0) {
          await whilePending?.(remainingCommandMs);
        }
        await delay(Math.min(100, Math.max(0, replyDeadline - Date.now())));
      } else {
        const remainingExtensionMs = extensionDeadline - Date.now();
        if (remainingExtensionMs <= 0) {
          break;
        }
        await delay(Math.min(100, remainingExtensionMs));
      }
    }
    if (started) {
      throw new errors.TimeoutError(`Flutter ${command.command} timed out after ${timeout} ms`);
    }
    throw new errors.TimeoutError(
      'Flutter web driver extension unavailable. Call enableFlutterDriverExtension() before runApp().',
    );
  }
}
