import {setTimeout as delay} from 'node:timers/promises';

import {Chromedriver} from 'appium-chromedriver';
import {errors} from 'appium/driver.js';

import {FLUTTER_WAIT_COMMANDS} from '../commands/execute/wait.js';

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

export class DesktopChrome {
  private readonly driver: Chromedriver;

  constructor(port?: number) {
    this.driver = new Chromedriver({
      port: port?.toString(),
      executable: process.env.CHROMEDRIVER_EXECUTABLE,
    });
  }

  start(headless = false): Promise<Record<string, unknown>> {
    return this.driver.start({
      browserName: 'chrome',
      'goog:chromeOptions': {args: headless ? ['--headless=new'] : []},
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

  async execute(command: Record<string, any>) {
    if (![...FLUTTER_WAIT_COMMANDS, 'tap', 'get_text'].includes(command.command)) {
      throw new errors.UnsupportedOperationError(`Unsupported desktop Chrome command: ${command.command}`);
    }
    const timeout = command.timeout ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeout) || timeout < 0) {
      throw new errors.InvalidArgumentError('Flutter timeout must be a non-negative integer in milliseconds');
    }
    const payload = JSON.stringify({...command, timeout: String(timeout)});
    const deadline = Date.now() + timeout;
    let started = false;
    do {
      if (!started) {
        started = Boolean(await this.runScript(START_COMMAND, [payload]));
      }
      if (started) {
        const result = await this.runScript('return window.$flutterDriverResult');
        if (typeof result === 'string') {
          const {isError, response} = JSON.parse(result);
          if (isError) {
            throw new Error(`Flutter ${command.command} failed: ${JSON.stringify(response)}`);
          }
          return response;
        }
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
