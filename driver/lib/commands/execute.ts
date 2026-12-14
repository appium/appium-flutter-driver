import {errors} from 'appium/driver.js';

/* eslint-disable @typescript-eslint/no-non-null-assertion */
import type {FlutterDriver} from '../driver.js';
import {reconnectAfterAppLaunch} from '../sessions/app-launch.js';
import {normalizeIsolateId} from '../sessions/isolate_socket.js';
import {sendFlutterCommand} from '../sessions/observatory.js';
import {reConnectFlutterDriver} from '../sessions/session.js';
import {launchApp} from './../ios/app.js';
import {assertVisible, assertNotVisible, assertTappable, type FinderInput} from './assertions.js';
import {longTap, scroll, scrollIntoView, scrollUntilVisible, scrollUntilTapable} from './execute/scroll.js';
import {checkCondition, waitFor, waitForAbsent, waitForTappable, type WaitCondition} from './execute/wait.js';

const flutterCommandRegex = /^[\s]*flutter[\s]*:(.+)/;

// Mirrors Flutter's TextInputAction enum from
// packages/flutter_driver/lib/src/common/text_input_action.dart.
export const TEXT_INPUT_ACTIONS = [
  'none',
  'unspecified',
  'done',
  'go',
  'search',
  'send',
  'next',
  'previous',
  'continueAction',
  'join',
  'route',
  'emergencyCall',
  'newline',
] as const;

export type TextInputAction = (typeof TEXT_INPUT_ACTIONS)[number];

const VALID_TEXT_INPUT_ACTIONS: ReadonlySet<string> = new Set(TEXT_INPUT_ACTIONS);

// Define types for better type safety
type CommandHandler = (driver: FlutterDriver, ...args: any[]) => Promise<any>;
type CommandMap = Record<string, CommandHandler>;

interface DragAndDropParams {
  startX: string;
  startY: string;
  endX: string;
  endY: string;
  duration: string;
}

interface DiagnosticsOptions {
  subtreeDepth?: number;
  includeProperties?: boolean;
}

interface LongTapOptions {
  durationMilliseconds: number;
  frequency?: number;
}

interface OffsetOptions {
  offsetType: 'bottomLeft' | 'bottomRight' | 'center' | 'topLeft' | 'topRight';
}

// Extract command handlers into a separate object for better organization
const vmCommandHandlers: CommandMap = {
  launchApp: async (driver, appId: string, opts = {}) => {
    const {arguments: args = [], environment: env = {}} = opts;
    await reconnectAfterAppLaunch.bind(driver)(async () => {
      await launchApp(driver.internalCaps.udid!, appId, args, env);
    });
  },
  connectObservatoryWsUrl: async (driver) => {
    await reConnectFlutterDriver.bind(driver)(driver.internalCaps);
  },
  getVMInfo: async (driver) => await driver.executeGetVMCommand(),
  setIsolateId: async (driver, isolateId: string) => {
    const id = normalizeIsolateId(isolateId);
    const isolate = await driver.socket!.getIsolate(id);
    driver.socket!.isolateId = id;
    return isolate;
  },
  getIsolate: async (driver, isolateId?: string) =>
    await driver.executeGetIsolateCommand(isolateId || driver.socket!.isolateId!),
  clearTimeline: async (driver) => {
    if (driver.nativeDesktop) {
      const result = await driver.socket!.call('clearVMTimeline');
      if (result?.type !== 'Success') {
        throw new Error('The Dart VM did not clear the timeline');
      }
      return;
    }
    const call1 = driver.socket!.call('_clearVMTimeline');
    const call2 = driver.socket!.call('clearVMTimeline');
    const response = await Promise.any([call1, call2]);
    if (response.type !== 'Success') {
      throw new Error(`Could not clear timeline, response was ${JSON.stringify(response)}`);
    }
  },
};

const commandHandlers: CommandMap = {
  forceGC: async (driver) => {
    if (driver.desktopChromium) {
      await driver.desktopChromium.collectGarbage();
      return;
    }
    if (driver.nativeDesktop) {
      const result = await driver.socket!.call('getAllocationProfile', {isolateId: driver.socket!.isolateId, gc: true});
      if (result?.type !== 'AllocationProfile') {
        throw new Error('The Dart VM did not return an allocation profile after garbage collection');
      }
      return;
    }
    const response = (await driver.socket!.call('_collectAllGarbage', {
      isolateId: driver.socket!.isolateId,
    })) as {type: string};
    if (response.type !== 'Success') {
      throw new Error(`Could not forceGC, response was ${JSON.stringify(response)}`);
    }
  },
  checkHealth: async (driver) => (await driver.executeElementCommand('get_health')).status,
  // The observatory WS URL the driver discovered + connected to (ws://host:port/[auth-code]/ws), or
  // null if not connected. Lets an external client attach its own Dart VM Service connection.
  getVMServiceUrl: async (driver) => driver.connectedVmServiceUrl,
  getLayerTree: async (driver, timeout?: number) =>
    (await driver.executeElementCommand('get_layer_tree', '', {timeout})).tree,
  getRenderTree: async (driver) => (await driver.executeElementCommand('get_render_tree')).tree,
  getBottomLeft: async (driver, finder: string) =>
    driver.executeElementCommand('get_offset', finder, {offsetType: 'bottomLeft'}),
  getBottomRight: async (driver, finder: string) =>
    driver.executeElementCommand('get_offset', finder, {offsetType: 'bottomRight'}),
  getCenter: async (driver, finder: string) =>
    driver.executeElementCommand('get_offset', finder, {offsetType: 'center'}),
  getTopLeft: async (driver, finder: string) =>
    driver.executeElementCommand('get_offset', finder, {offsetType: 'topLeft'}),
  getTopRight: async (driver, finder: string) =>
    driver.executeElementCommand('get_offset', finder, {offsetType: 'topRight'}),
  getOffset: async (driver, elementBase64: string, options: OffsetOptions) =>
    await driver.executeElementCommand('get_offset', elementBase64, options),
  waitForCondition: async (driver, conditionName: string) =>
    await driver.executeElementCommand('waitForCondition', '', {
      conditionName,
    }),
  getRenderObjectDiagnostics: async (driver, elementBase64: string, opts: DiagnosticsOptions = {}) => {
    const {subtreeDepth = 0, includeProperties = true} = opts;
    return await driver.executeElementCommand('get_diagnostics_tree', elementBase64, {
      diagnosticsType: 'renderObject',
      includeProperties,
      subtreeDepth,
    });
  },
  getWidgetDiagnostics: async (driver, elementBase64: string, opts: DiagnosticsOptions = {}) => {
    const {subtreeDepth = 0, includeProperties = true} = opts;
    return await driver.executeElementCommand('get_diagnostics_tree', elementBase64, {
      diagnosticsType: 'widget',
      includeProperties,
      subtreeDepth,
    });
  },
  setSemantics: async (driver, enabled: boolean, timeout?: number) => {
    if (typeof enabled !== 'boolean') {
      throw new errors.InvalidArgumentError('setSemantics expects a boolean');
    }
    const result = await driver.executeElementCommand('set_semantics', '', {enabled, timeout});
    return result.changedState;
  },
  getSemanticsId: async (driver, elementBase64: string) =>
    (await driver.executeElementCommand('get_semantics_id', elementBase64)).id,
  waitForAbsent: async (driver, finder: string, timeout?: number) => await waitForAbsent(driver, finder, timeout),
  waitFor: async (driver, finder: string, timeout?: number) => await waitFor(driver, finder, timeout),
  waitForTappable: async (driver, finder: string, timeout?: number) => await waitForTappable(driver, finder, timeout),
  checkCondition: async (driver, condition: WaitCondition, finder: string, timeout?: number) =>
    await checkCondition(driver, condition, finder, timeout),
  scroll: async (driver, finder: string, opts: any) => await scroll(driver, finder, opts),
  scrollUntilVisible: async (driver, finder: string, opts: any) => await scrollUntilVisible(driver, finder, opts),
  scrollUntilTapable: async (driver, finder: string, opts: any) => await scrollUntilTapable(driver, finder, opts),
  scrollIntoView: async (driver, finder: string, opts: any) => await scrollIntoView(driver, finder, opts),
  setTextEntryEmulation: async (driver, enabled: boolean) =>
    await sendFlutterCommand(driver, {
      command: 'set_text_entry_emulation',
      enabled,
    }),
  enterText: async (driver, text: string) => await sendFlutterCommand(driver, {command: 'enter_text', text}),
  sendTextInputAction: async (driver, action: TextInputAction) => {
    if (typeof action !== 'string' || !VALID_TEXT_INPUT_ACTIONS.has(action)) {
      let formattedAction: string;
      try {
        formattedAction = JSON.stringify(action) ?? String(action);
      } catch {
        formattedAction = String(action);
      }
      throw new errors.InvalidArgumentError(
        `Invalid text input action: ${formattedAction}. Valid actions are: ${TEXT_INPUT_ACTIONS.join(', ')}`,
      );
    }
    return await driver.executeElementCommand('send_text_input_action', '', {action});
  },
  requestData: async (driver, message: string) =>
    await sendFlutterCommand(driver, {
      command: 'request_data',
      message,
    }),
  longTap: async (driver, finder: string, durationOrOptions: LongTapOptions) =>
    await longTap(driver, finder, durationOrOptions),
  waitUntilNoTransientCallbacks: async (driver, timeout?: number) =>
    driver.executeElementCommand('waitForCondition', '', {conditionName: 'NoTransientCallbacksCondition', timeout}),
  waitForFirstFrame: async (driver) =>
    await driver.executeElementCommand('waitForCondition', '', {
      conditionName: 'FirstFrameRasterizedCondition',
    }),
  setFrameSync: async (driver, enabled: boolean, durationMilliseconds: number) =>
    await sendFlutterCommand(driver, {
      command: 'set_frame_sync',
      enabled,
      timeout: durationMilliseconds,
    }),
  clickElement: async (driver, finder: string, opts: {timeout?: number} = {}) => {
    const {timeout = 1000} = opts;
    return await driver.executeElementCommand('tap', finder, {timeout});
  },
  dragAndDropWithCommandExtension: async (driver, params: DragAndDropParams) =>
    await sendFlutterCommand(driver, {
      command: 'dragAndDropWithCommandExtension',
      ...params,
    }),
  assertVisible: async (driver, input: FinderInput, timeout = 5000) => await assertVisible(driver, input, timeout),
  assertNotVisible: async (driver, input: FinderInput, timeout = 5000) =>
    await assertNotVisible(driver, input, timeout),
  assertTappable: async (driver, input: FinderInput, timeout = 5000) => await assertTappable(driver, input, timeout),
  customCommandExtension: async (driver, params: {command: string; args?: Record<string, unknown>}) => {
    if (typeof params?.command !== 'string' || !params.command.trim()) {
      throw new errors.InvalidArgumentError('customCommandExtension requires a non-empty command name');
    }
    const {command, args = {}} = params;
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw new errors.InvalidArgumentError('customCommandExtension args must be an object');
    }
    return await driver.executeElementCommand(command, undefined, args);
  },
  getTextWithCommandExtension: async (driver, params: {findBy: string}) =>
    await sendFlutterCommand(driver, {
      command: 'getTextWithCommandExtension',
      findBy: params.findBy,
    }),
};
export const execute = async function (this: FlutterDriver, rawCommand: string, args: any[]) {
  const matching = rawCommand.match(flutterCommandRegex);
  if (!matching) {
    throw new errors.UnsupportedOperationError(`Command not supported: "${rawCommand}"`);
  }

  const command = matching[1].trim();
  if (this.nativeDesktop && command === 'launchApp') {
    throw new errors.UnsupportedOperationError('flutter:launchApp requires an iOS device session');
  }
  if (this.desktopChromium && command === 'getClipboard') {
    return this.desktopChromium.clipboard(args[0]);
  }
  if (this.desktopChromium && command === 'setClipboard') {
    const [content, contentType] = args;
    if (typeof content !== 'string') {
      throw new errors.InvalidArgumentError('setClipboard expects a base64-encoded string');
    }
    return this.desktopChromium.clipboard(contentType, content);
  }
  if (Object.hasOwn(vmCommandHandlers, command) && this.desktopChromium) {
    throw new errors.UnsupportedOperationError(`${rawCommand} requires a mobile app or a Dart VM Service connection`);
  }
  const handlers = Object.hasOwn(vmCommandHandlers, command) ? vmCommandHandlers : commandHandlers;
  if (!Object.hasOwn(handlers, command)) {
    throw new errors.UnsupportedOperationError(`Command not supported: "${rawCommand}"`);
  }
  const handler = handlers[command];
  return await handler(this, ...args);
};
