import {type ChildProcess, execFileSync, spawn} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const APPIUM = path.join(ROOT, 'node_modules/.bin/appium');
const FAKE_DRIVER = path.join(ROOT, 'node_modules/@appium/fake-driver');
const FAKE_APP = '<AppiumAUT><App><title>Fake</title></App></AppiumAUT>';

export interface ServerResponse {
  status: number;
  value: any;
}

/** A real Appium server with the plugin and the fake driver installed into a throwaway APPIUM_HOME. */
export class AppiumHost {
  readonly app: string;
  private output = '';

  private constructor(
    private readonly home: string,
    private readonly port: number,
    private readonly proc: ChildProcess,
  ) {
    this.app = path.join(home, 'app.xml');
    proc.stdout?.on('data', (d) => (this.output += d));
    proc.stderr?.on('data', (d) => (this.output += d));
  }

  static async start(): Promise<AppiumHost> {
    const home = mkdtempSync(path.join(tmpdir(), 'flutter-plugin-host-'));
    const env = {...process.env, APPIUM_HOME: home};
    execFileSync(APPIUM, ['driver', 'install', '--source=local', FAKE_DRIVER], {env, stdio: 'pipe'});
    execFileSync(APPIUM, ['plugin', 'install', '--source=local', ROOT], {env, stdio: 'pipe'});
    writeFileSync(path.join(home, 'app.xml'), FAKE_APP);
    const port = await freePort();
    const proc = spawn(
      APPIUM,
      ['server', '--address=127.0.0.1', `--port=${port}`, '--use-drivers=fake', '--use-plugins=flutter'],
      {env},
    );
    const host = new AppiumHost(home, port, proc);
    try {
      await host.waitUntilReady();
    } catch (err) {
      await host.stop();
      throw err;
    }
    return host;
  }

  /** Server log, for failure messages. */
  get log(): string {
    return this.output;
  }

  async request(method: string, route: string, body?: unknown): Promise<ServerResponse> {
    const response = await fetch(`http://127.0.0.1:${this.port}${route}`, {
      method,
      headers: {'Content-Type': 'application/json'},
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });
    const json = (await response.json()) as {value: unknown};
    return {status: response.status, value: json.value};
  }

  /** Creates a fake-driver session with the given extra capabilities. */
  async createSession(extra: Record<string, unknown> = {}): Promise<ServerResponse & {sessionId?: string}> {
    const res = await this.request('POST', '/session', {
      capabilities: {
        alwaysMatch: {platformName: 'Fake', 'appium:automationName': 'Fake', 'appium:app': this.app, ...extra},
      },
    });
    return {...res, sessionId: res.value?.sessionId};
  }

  async stop(): Promise<void> {
    if (this.proc.exitCode === null && this.proc.signalCode === null) {
      const exited = new Promise((resolve) => this.proc.once('exit', resolve));
      this.proc.kill('SIGTERM');
      await exited;
    }
    rmSync(this.home, {recursive: true, force: true});
  }

  private async waitUntilReady(): Promise<void> {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (this.proc.exitCode !== null) {
        throw new Error(`Appium exited with ${this.proc.exitCode}:\n${this.output}`);
      }
      try {
        await this.request('GET', '/status');
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    throw new Error(`Appium did not start:\n${this.output}`);
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address() as {port: number};
  await new Promise((resolve) => server.close(resolve));
  return port;
}
