import {errors} from 'appium/driver.js';

import type {ScrollUntilRequest} from '../transport.js';
import {VmTransport} from '../vm/vm-transport.js';

const MAX_DESKTOP_FINDER_WAIT_MS = 250;

/** The VM transport of a desktop app, where the app is scrolled through the Flutter driver only. */
export class DesktopVmTransport extends VmTransport {
  /** Collects the garbage of the main isolate, and checks the allocation profile that the VM returns. */
  public async forceGC(): Promise<void> {
    const result = await this.call('getAllocationProfile', {isolateId: this.isolateId, gc: true});
    if (result?.type !== 'AllocationProfile') {
      throw new Error('The Dart VM did not return an allocation profile after garbage collection');
    }
  }

  /** Probes the finder before each drag, because a newly built item can still be outside the hit-test area. */
  public async scrollUntil(request: ScrollUntilRequest): Promise<unknown> {
    const {gesture, remainingMs, waitForReply} = request;
    const gestureFits = (ms?: number) => ms === undefined || gesture.durationMilliseconds < ms;
    for (;;) {
      const ms = remainingMs();
      if (!gestureFits(ms)) {
        await waitForReply(request.wait(ms, ms), ms);
        break;
      }

      // Reserve enough of the command timeout for the next drag.
      const finderBudget = (ms ?? Infinity) - gesture.durationMilliseconds;
      const probeMs = Math.min(MAX_DESKTOP_FINDER_WAIT_MS, Math.max(1, finderBudget));
      try {
        await waitForReply(request.wait(probeMs, ms), ms);
        break;
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) {
          throw error;
        }
      }

      const dragMs = remainingMs();
      if (gestureFits(dragMs)) {
        await waitForReply(request.drag(dragMs), dragMs);
      }
    }
    const ms = remainingMs();
    return waitForReply(request.intoView(ms, ms), ms);
  }
}
