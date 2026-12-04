import {setTimeout as delay} from 'node:timers/promises';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';

import {decode} from './base64url.js';

const DEFAULT_TIMEOUT_MS = 10000;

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

  start(headless = false): Promise<Record<string, unknown>> {
    return this.driver.start({
      browserName: this.browserName,
      [this.browserName === 'MicrosoftEdge' ? 'ms:edgeOptions' : 'goog:chromeOptions']: {
        args: headless ? ['--headless=new'] : [],
      },
    });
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

  collectGarbage() {
    const vendor = this.browserName === 'MicrosoftEdge' ? 'ms' : 'goog';
    return this.driver.sendCommand(`/${vendor}/cdp/execute`, 'POST', {cmd: 'HeapProfiler.collectGarbage', params: {}});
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
      await this.runScript('return navigator.clipboard.writeText(arguments[0])', [
        Buffer.from(content, 'base64').toString('utf8'),
      ]);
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

  // Flutter web has a single reply slot. Keep the Flutter finder wait active and
  // scroll through ChromeDriver so the gestures cannot overwrite that reply.
  async scrollUntil(
    wait: 'waitFor' | 'waitForTappable',
    finder: string,
    center: {dx: number; dy: number},
    delta: {dx: number; dy: number},
    duration: number,
    frequency = 60,
    timeout?: number,
  ) {
    if (!Number.isFinite(duration) || duration < 0 || !Number.isFinite(frequency) || frequency <= 0) {
      throw new errors.InvalidArgumentError('Scroll duration must be non-negative and frequency must be positive');
    }
    const viewport = await this.runScript('return [window.innerWidth, window.innerHeight]');
    if (!Array.isArray(viewport)) {
      throw new Error('The browser did not return the viewport dimensions');
    }
    const x = Math.round(center.dx);
    const y = Math.round(center.dy);
    const endX = Math.max(0, Math.min(viewport[0] - 1, Math.round(x + delta.dx)));
    const endY = Math.max(0, Math.min(viewport[1] - 1, Math.round(y + delta.dy)));
    const distance = Math.max(Math.abs(endX - x), Math.abs(endY - y));
    const steps = Math.max(1, Math.min(distance, Math.round((duration * frequency) / 1000)));
    const moves = Array.from({length: steps}, (_, i) => ({
      type: 'pointerMove',
      x: x + Math.round(((endX - x) * (i + 1)) / steps),
      y: y + Math.round(((endY - y) * (i + 1)) / steps),
      duration: Math.round((duration * (i + 1)) / steps) - Math.round((duration * i) / steps),
    }));
    const actions = [
      {type: 'pointerMove', x, y, duration: 0},
      {type: 'pointerDown', button: 0},
      ...moves,
      // Release after the pointer stops so a fling cannot skip the target
      // while Flutter waits for the next idle frame.
      {type: 'pause', duration: 100},
      {type: 'pointerUp', button: 0},
    ];
    const result = await this.execute({...JSON.parse(decode(finder)), command: wait, timeout}, async () => {
      await this.driver.sendCommand('/actions', 'POST', {
        actions: [{type: 'pointer', id: 'flutter-scroll', parameters: {pointerType: 'touch'}, actions}],
      });
    });
    if (result.isError) {
      throw new Error(`Flutter ${wait} failed: ${result.response}`);
    }
  }

  async execute(command: Record<string, any>, whilePending?: () => Promise<void>) {
    const timeout = command.timeout ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeout) || timeout < 0) {
      throw new errors.InvalidArgumentError('Flutter timeout must be a non-negative integer in milliseconds');
    }
    // Flutter web decodes the entire message as Map<String, String>.
    const params = Object.entries({...command, timeout}).filter(([, value]) => value !== undefined);
    const payload = JSON.stringify(Object.fromEntries(params.map(([key, value]) => [key, String(value)])));
    const deadline = Date.now() + timeout;
    let started = false;
    do {
      if (!started) {
        started = Boolean(await this.runScript(START_COMMAND, [payload]));
      }
      if (started) {
        const result = await this.runScript('return window.$flutterDriverResult');
        if (typeof result === 'string') {
          return JSON.parse(result) as {isError: boolean; response: any};
        }
        await whilePending?.();
      }
      await delay(Math.min(100, Math.max(0, deadline - Date.now())));
    } while (Date.now() < deadline);
    throw new errors.TimeoutError(
      started
        ? `Flutter ${command.command} timed out after ${timeout} ms`
        : 'Flutter web driver extension unavailable. Call enableFlutterDriverExtension() before runApp().',
    );
  }
}
