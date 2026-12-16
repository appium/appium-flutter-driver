import {errors} from 'appium/driver.js';

import type {DriverReply, FlutterTransport, ScrollUntilRequest, VmService} from '../transport.js';
import {decode} from '../vm/base64url.js';
import type {DesktopChromium} from './chromium-browser.js';

/** Flutter driver commands through the Flutter web app of a desktop browser. */
export class ChromiumTransport implements FlutterTransport {
  public readonly vm: VmService | null = null;

  constructor(private readonly browser: DesktopChromium) {}

  public send(command: {command: string; [key: string]: unknown}, replyTimeout?: number | null): Promise<DriverReply> {
    return this.browser.execute(command, undefined, replyTimeout);
  }

  public screenshot(): Promise<string> {
    return this.browser.screenshot();
  }

  public async forceGC(): Promise<void> {
    await this.browser.collectGarbage();
  }

  public clipboard(...args: [contentType?: string, content?: string]): Promise<unknown> {
    return this.browser.clipboard(...args);
  }

  /** Drags the scrollable with pointer actions while the browser polls the finder. */
  public async scrollUntil(request: ScrollUntilRequest): Promise<unknown> {
    const {command, item, remainingMs} = request;
    const {dxScroll = 0, dyScroll = 0, durationMilliseconds: duration = 100, frequency = 60} = request.options;
    const center = await request.centerOf(remainingMs());
    const browser = this.browser;
    if (!Number.isFinite(duration) || duration < 0 || !Number.isFinite(frequency) || frequency <= 0) {
      throw new errors.InvalidArgumentError('Scroll duration must be non-negative and frequency must be positive');
    }
    const viewport = await browser.viewportSize();
    if (!Array.isArray(viewport)) {
      throw new Error('The browser did not return the viewport dimensions');
    }
    const clamp = (coordinate: number, size: number) => Math.max(0, Math.min(size - 1, Math.round(coordinate)));
    const x = clamp(center.dx, viewport[0]);
    const y = clamp(center.dy, viewport[1]);
    const endX = clamp(x + dxScroll, viewport[0]);
    const endY = clamp(y + dyScroll, viewport[1]);
    const distance = Math.max(Math.abs(endX - x), Math.abs(endY - y));
    const steps = Math.max(1, Math.min(distance, Math.round((duration * frequency) / 1000)));
    const moves = Array.from({length: steps}, (_, i) => ({
      type: 'pointerMove',
      x: x + Math.round(((endX - x) * (i + 1)) / steps),
      y: y + Math.round(((endY - y) * (i + 1)) / steps),
      duration: Math.round((duration * (i + 1)) / steps) - Math.round((duration * i) / steps),
    }));
    const releasePauseMs = 100;
    const actions = [
      {type: 'pointerMove', x, y, duration: 0},
      {type: 'pointerDown', button: 0},
      ...moves,
      // Release after the pointer stops so a fling cannot skip the target
      // while Flutter waits for the next idle frame.
      {type: 'pause', duration: releasePauseMs},
      {type: 'pointerUp', button: 0},
    ];
    // Flutter has one reply slot. Keep polling it even when ChromeDriver rejects a gesture.
    const timeout = remainingMs();
    const result = await browser.execute(
      {...JSON.parse(decode(item)), command, timeout},
      async (remainingMs) => {
        if (duration + releasePauseMs > remainingMs) {
          return;
        }
        try {
          await browser.performActions([
            {type: 'pointer', id: 'flutter-scroll', parameters: {pointerType: 'touch'}, actions},
          ]);
        } catch {
          // A rejected sequence may have left a pointer down. Reset before retrying.
          await browser.releaseActions().catch(() => {});
        }
      },
      null,
    );
    if (result.isError) {
      throw new Error(`Flutter ${command} failed: ${JSON.stringify(result.response)}`);
    }
    return request.intoView(remainingMs(), null);
  }
}
