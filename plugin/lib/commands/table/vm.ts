import {errors} from 'appium/driver.js';

import {normalizeIsolateId} from '../../vm/isolates.js';
import type {CommandContext} from '../call.js';

/** VM-level scripts: health, the VM service, isolates, timeline and garbage collection. */
export const vmCommands = {
  checkHealth: async (ctx: CommandContext) => (await ctx.command('get_health')).status,
  getVMServiceUrl: async (ctx: CommandContext) => ctx.session.vmServiceUrl ?? null,
  getVMInfo: (ctx: CommandContext) => ctx.session.call('getVM'),
  getIsolate: (ctx: CommandContext, [isolateId]: unknown[]) =>
    ctx.session.call('getIsolate', {isolateId: isolateOf(ctx, isolateId)}),
  setIsolateId: async (ctx: CommandContext, [isolateId]: unknown[]) => {
    const id = isolateOf(ctx, isolateId);
    const isolate = await ctx.session.call('getIsolate', {isolateId: id});
    ctx.session.useIsolate(id);
    return isolate;
  },
  // Which of the two names the VM knows depends on its version
  clearTimeline: async (ctx: CommandContext) => {
    const reply = await Promise.any([ctx.session.call('_clearVMTimeline'), ctx.session.call('clearVMTimeline')]).catch(
      (err: AggregateError) => {
        throw err.errors[0];
      },
    );
    expectSuccess(reply, 'clear the timeline');
    return null;
  },
  forceGC: async (ctx: CommandContext) => {
    expectSuccess(
      await ctx.session.call('_collectAllGarbage', {isolateId: ctx.session.currentIsolateId}),
      'collect garbage',
    );
    return null;
  },
  connectObservatoryWsUrl: async (ctx: CommandContext) => {
    await ctx.session.reconnect();
    return null;
  },
};

function isolateOf(ctx: CommandContext, isolateId: unknown): string {
  if (isolateId === undefined || isolateId === null || isolateId === '') {
    return ctx.session.currentIsolateId as string;
  }
  if (typeof isolateId !== 'string' && typeof isolateId !== 'number') {
    throw new errors.InvalidArgumentError('isolateId must be a string or a number');
  }
  return normalizeIsolateId(isolateId);
}

function expectSuccess(reply: {type?: string} | undefined, action: string): void {
  if (reply?.type !== 'Success') {
    throw new errors.UnknownError(`Could not ${action}, response was ${JSON.stringify(reply)}`);
  }
}
