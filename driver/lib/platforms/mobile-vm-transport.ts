import {setTimeout as delay} from 'node:timers/promises';

import {errors} from 'appium/driver.js';

import type {ScrollUntilRequest} from '../transport.js';
import {VmTransport} from '../vm/vm-transport.js';

/** The VM transport of a mobile app, where the scrolling gestures go through the native driver. */
export class MobileVmTransport extends VmTransport {
  /** Collects the garbage of every isolate. */
  public async forceGC(): Promise<void> {
    const response = (await this.call('_collectAllGarbage', {isolateId: this.isolateId})) as {type: string};
    if (response.type !== 'Success') {
      throw new Error(`Could not forceGC, response was ${JSON.stringify(response)}`);
    }
  }

  /** Scrolls while the finder is pending, so that a failure during a gesture is retained. */
  public async scrollUntil(request: ScrollUntilRequest): Promise<unknown> {
    const {gesture, remainingMs, waitForReply} = request;
    // Observe the finder immediately so a failure during a gesture is retained.
    const finderTimeout = remainingMs();
    const target = request.wait(finderTimeout, finderTimeout);
    let pending = true;
    const finishWait = () => {
      pending = false;
    };
    void target.then(finishWait, finishWait);
    while (pending) {
      const ms = remainingMs();
      if (ms !== undefined && gesture.durationMilliseconds >= ms) {
        await waitForReply(target, ms);
        break;
      }
      try {
        await waitForReply(request.drag(ms), ms);
      } catch (error) {
        if (error instanceof errors.TimeoutError || error instanceof errors.InvalidArgumentError) {
          throw error;
        }
        // A transient gesture error can be retried while the finder is pending.
        await delay(Math.min(10, remainingMs() ?? 10));
      }
    }
    await target;
    const ms = remainingMs();
    return waitForReply(request.intoView(ms, ms), ms);
  }
}
