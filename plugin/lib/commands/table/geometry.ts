import {errors} from 'appium/driver.js';

import type {CommandContext} from '../call.js';
import {booleanArg, finderArg, optionalTimeoutArg, optionsArg} from './args.js';

const OFFSETS = ['bottomLeft', 'bottomRight', 'center', 'topLeft', 'topRight'] as const;

const offset = (type: (typeof OFFSETS)[number]) => (ctx: CommandContext, args: unknown[]) =>
  ctx.command('get_offset', {finder: finderArg(args[0]).finder, args: {offsetType: type}});

/** Geometry, render trees, diagnostics and semantics scripts. */
export const geometryCommands = {
  getBottomLeft: offset('bottomLeft'),
  getBottomRight: offset('bottomRight'),
  getCenter: offset('center'),
  getTopLeft: offset('topLeft'),
  getTopRight: offset('topRight'),
  getOffset: (ctx: CommandContext, [finder, options]: unknown[]) => {
    const {offsetType} = optionsArg(options);
    if (!(OFFSETS as readonly unknown[]).includes(offsetType)) {
      throw new errors.InvalidArgumentError(`offsetType must be one of: ${OFFSETS.join(', ')}`);
    }
    return ctx.command('get_offset', {finder: finderArg(finder).finder, args: {offsetType}});
  },
  getLayerTree: async (ctx: CommandContext, [timeout]: unknown[]) =>
    (await ctx.command('get_layer_tree', {timeout: optionalTimeoutArg(timeout)})).tree,
  getRenderTree: async (ctx: CommandContext) => (await ctx.command('get_render_tree')).tree,
  getWidgetDiagnostics: (ctx: CommandContext, args: unknown[]) => diagnostics(ctx, 'widget', args),
  getRenderObjectDiagnostics: (ctx: CommandContext, args: unknown[]) => diagnostics(ctx, 'renderObject', args),
  setSemantics: async (ctx: CommandContext, [enabled, timeout]: unknown[]) =>
    (
      await ctx.command('set_semantics', {
        args: {enabled: booleanArg(enabled, 'setSemantics expects a boolean')},
        timeout: optionalTimeoutArg(timeout),
      })
    ).changedState,
  getSemanticsId: async (ctx: CommandContext, [finder]: unknown[]) =>
    (await ctx.command('get_semantics_id', {finder: finderArg(finder).finder})).id,
};

function diagnostics(ctx: CommandContext, diagnosticsType: string, [finder, options]: unknown[]) {
  const {subtreeDepth = 0, includeProperties = true} = optionsArg(options);
  return ctx.command('get_diagnostics_tree', {
    finder: finderArg(finder).finder,
    args: {diagnosticsType, includeProperties, subtreeDepth},
  });
}
