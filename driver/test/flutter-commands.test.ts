import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {describe, it, type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {errors} from 'appium/driver.js';
import {Server} from 'rpc-websockets';

import {assertNotVisible, assertTappable, assertVisible, type FinderInput} from '../build/lib/commands/assertions.js';
import {
  driverShouldDoProxyCmd,
  FLUTTER_CONTEXT_NAME,
  getContexts,
  getCurrentContext,
  NATIVE_CONTEXT_NAME,
  setContext,
} from '../build/lib/commands/context.js';
import {clear, getText, setValue} from '../build/lib/commands/element.js';
import {execute, TEXT_INPUT_ACTIONS} from '../build/lib/commands/execute.js';
import {
  longTap as executeLongTap,
  scroll,
  scrollIntoView,
  scrollUntilTapable,
  scrollUntilVisible,
} from '../build/lib/commands/execute/scroll.js';
import {click, longTap, performTouch, tap, tapEl} from '../build/lib/commands/gesture.js';
import {getScreenshot} from '../build/lib/commands/screen.js';
import {FlutterDriver} from '../build/lib/driver.js';
import {getObservatoryWsUri} from '../build/lib/sessions/android.js';
import {FlutterCommandTimeoutError} from '../build/lib/sessions/errors.js';
import type {IsolateSocket} from '../build/lib/sessions/isolate_socket.js';
import {LogMonitor, type LogEntry} from '../build/lib/sessions/log-monitor.js';
import {nativeDesktopEndpoint} from '../build/lib/sessions/native-desktop.js';
import {connectSocket, executeElementCommand, extractObservatoryUrl} from '../build/lib/sessions/observatory.js';
import {tcpPort} from './server.js';

function recordElementCommands(response: unknown) {
  const calls: unknown[][] = [];
  const driver = {
    async executeElementCommand(...args: unknown[]) {
      calls.push(args);
      return response;
    },
  };
  return {driver, calls};
}

async function startVmServer(isolateIds = ['isolates/1']) {
  const server = new Server({host: '127.0.0.1', port: 0});
  await new Promise<void>((resolve) => server.once('listening', resolve));
  server.register('getVM', () => ({isolates: isolateIds.map((id) => ({name: 'main', id}))}), '/ws');
  server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');
  return server;
}

describe('Flutter commands', () => {
  describe('element commands', () => {
    const finder = 'item';
    const response = {tree: 'render tree', status: 'ok', id: 42};
    const cases: [command: string, args: unknown[], expectedCall: unknown[], expectedResult?: unknown][] = [
      ['checkHealth', [], ['get_health'], 'ok'],
      ['getRenderTree', [], ['get_render_tree'], 'render tree'],
      ['getSemanticsId', [finder], ['get_semantics_id', finder], 42],
      ['getOffset', [finder, {offsetType: 'center'}], ['get_offset', finder, {offsetType: 'center'}]],
      ['waitForCondition', ['myCondition'], ['waitForCondition', '', {conditionName: 'myCondition'}]],
      ['waitForFirstFrame', [], ['waitForCondition', '', {conditionName: 'FirstFrameRasterizedCondition'}]],
      ['longTap', [finder, {}], ['scroll', finder, {dx: 0, dy: 0, duration: 1000000, frequency: 60}]],
      [
        'scroll',
        [finder, {dx: -5, dy: 10, durationMilliseconds: 25}],
        ['scroll', finder, {dx: -5, dy: 10, duration: 25000, frequency: 60}, undefined],
      ],
      [
        'scrollIntoView',
        [finder, {alignment: 0.5, timeout: 250}],
        ['scrollIntoView', finder, {alignment: 0.5, timeout: 250}, undefined],
      ],
    ];
    for (const [command, args, expectedCall, expectedResult = response] of cases) {
      it(`${command} calls ${expectedCall[0]}`, async () => {
        const {driver, calls} = recordElementCommands(response);
        assert.equal(await execute.call(driver, `flutter:${command}`, args), expectedResult);
        assert.deepEqual(calls, [expectedCall]);
      });
    }

    for (const [label, args, timeout] of [
      ['defaults to 1000 ms', [finder], 1000],
      ['honors a zero timeout', [finder, {timeout: 0}], 0],
    ] as const) {
      it(`clickElement ${label}`, async () => {
        const {driver, calls} = recordElementCommands(response);
        assert.equal(await execute.call(driver, 'flutter:clickElement', args), response);
        assert.deepEqual(calls, [['tap', finder, {timeout}]]);
      });
    }

    for (const [command, diagnosticsType] of [
      ['getRenderObjectDiagnostics', 'renderObject'],
      ['getWidgetDiagnostics', 'widget'],
    ]) {
      it(`${command} applies defaults and honors explicit options`, async () => {
        const {driver, calls} = recordElementCommands(response);
        for (const args of [[finder], [finder, {includeProperties: false, subtreeDepth: 2}]]) {
          assert.equal(await execute.call(driver, `flutter:${command}`, args), response);
        }
        assert.deepEqual(calls, [
          ['get_diagnostics_tree', finder, {diagnosticsType, includeProperties: true, subtreeDepth: 0}],
          ['get_diagnostics_tree', finder, {diagnosticsType, includeProperties: false, subtreeDepth: 2}],
        ]);
      });
    }

    for (const command of ['waitFor', 'waitForAbsent', 'waitForTappable']) {
      it(`${command} returns the finder and validates the optional timeout`, async () => {
        const {driver, calls} = recordElementCommands(response);
        for (const args of [[finder], [finder, 0]]) {
          assert.equal(await execute.call(driver, `flutter:${command}`, args), finder);
        }
        await assert.rejects(execute.call(driver, `flutter:${command}`, [finder, 'slow']), errors.InvalidArgumentError);
        assert.deepEqual(calls, [
          [command, finder, {}, undefined],
          [command, finder, {timeout: 0}, undefined],
        ]);
      });
    }

    it('checkCondition returns true on success, false on TimeoutError, and rethrows other errors', async () => {
      const {driver, calls} = recordElementCommands(response);
      for (const [condition, args] of [
        ['waitFor', [finder]],
        ['waitForAbsent', [finder, 0]],
        ['waitForTappable', [finder, 500]],
      ] as const) {
        assert.equal(await execute.call(driver, 'flutter:checkCondition', [condition, ...args]), true);
      }
      assert.deepEqual(calls, [
        ['waitFor', finder, {timeout: 5000}, undefined],
        ['waitForAbsent', finder, {timeout: 0}, undefined],
        ['waitForTappable', finder, {timeout: 500}, undefined],
      ]);

      const timeoutDriver = {
        executeElementCommand: async () => {
          throw new FlutterCommandTimeoutError('Timeout while executing waitFor: timed out');
        },
      };
      for (const condition of ['waitFor', 'waitForAbsent', 'waitForTappable']) {
        assert.equal(await execute.call(timeoutDriver, 'flutter:checkCondition', [condition, finder, 100]), false);
      }

      for (const err of [
        new errors.TimeoutError('Flutter web driver extension unavailable'),
        new Error('Uncaught extension error'),
      ]) {
        const failingDriver = {
          executeElementCommand: async () => {
            throw err;
          },
        };
        await assert.rejects(execute.call(failingDriver, 'flutter:checkCondition', ['waitFor', finder, 100]), err);
      }

      for (const invalid of [undefined, 'unknown', 'toString', 42]) {
        await assert.rejects(
          execute.call(driver, 'flutter:checkCondition', [invalid, finder, 100]),
          errors.InvalidArgumentError,
        );
      }
      await assert.rejects(
        execute.call(driver, 'flutter:checkCondition', ['waitFor', finder, 'slow']),
        errors.InvalidArgumentError,
      );
    });
    for (const [command, wait, options] of [
      ['assertVisible', 'waitFor', {visible: true}],
      ['assertNotVisible', 'waitForAbsent', {}],
      ['assertTappable', 'waitForTappable', {}],
    ] as const) {
      it(`${command} forwards the finder and timeout and preserves the cause of a failure`, async (t) => {
        const cause = new Error('finder timed out');
        const dispatch = t.mock.fn(async (..._args: unknown[]) => {
          throw cause;
        });
        await assert.rejects(execute.call({executeElementCommand: dispatch}, `flutter:${command}`, [finder, 200]), {
          cause,
        });
        assert.deepEqual(dispatch.mock.calls[0].arguments, [wait, finder, {timeout: 200, ...options}]);
      });
    }
  });

  describe('Flutter transport commands', () => {
    const drag = {startX: '1', startY: '2', endX: '3', endY: '4', duration: '50'};
    const cases: [command: string, args: unknown[], payload: object][] = [
      ['setTextEntryEmulation', [false], {command: 'set_text_entry_emulation', enabled: false}],
      ['enterText', ['hello'], {command: 'enter_text', text: 'hello'}],
      ['requestData', ['status'], {command: 'request_data', message: 'status'}],
      ['setFrameSync', [false, 25], {command: 'set_frame_sync', enabled: false, timeout: 25}],
      ['dragAndDropWithCommandExtension', [drag], {command: 'dragAndDropWithCommandExtension', ...drag}],
      ['getTextWithCommandExtension', [{findBy: 'key'}], {command: 'getTextWithCommandExtension', findBy: 'key'}],
    ];
    for (const [command, args, payload] of cases) {
      for (const transport of ['Dart VM', 'Chromium']) {
        it(`${command} sends the expected payload over ${transport} and returns its response`, async (t) => {
          const result = {response: 'received'};
          const send = t.mock.fn(async (_payload: unknown) => result);
          const driver =
            transport === 'Chromium' ? {desktopChromium: {execute: send}} : {socket: {executeSocketCommand: send}};
          assert.equal(await execute.call(driver, `flutter:${command}`, args), result);
          assert.deepEqual(
            send.mock.calls.map(({arguments: [request]}) => request),
            [payload],
          );
        });
      }
    }
  });

  describe('VM service commands', () => {
    it('getVMServiceUrl returns the current URL or null when disconnected', async () => {
      for (const connectedVmServiceUrl of [null, 'ws://localhost:9876/ws']) {
        assert.equal(await execute.call({connectedVmServiceUrl}, 'flutter:getVMServiceUrl', []), connectedVmServiceUrl);
      }
    });

    it('getVMInfo returns the VM response', async () => {
      const vm = {type: 'VM', isolates: []};
      assert.equal(await execute.call({executeGetVMCommand: async () => vm}, 'flutter:getVMInfo', []), vm);
    });

    it('getIsolate uses the requested or current isolate and setIsolateId updates the current isolate', async (t) => {
      const getIsolate = t.mock.fn(async (id: string) => ({id}));
      const driver = {socket: {isolateId: 'first', getIsolate}, executeGetIsolateCommand: getIsolate};
      assert.deepEqual(await execute.call(driver, 'flutter:getIsolate', ['other']), {id: 'other'});
      assert.deepEqual(await execute.call(driver, 'flutter:getIsolate', []), {id: 'first'});
      assert.deepEqual(await execute.call(driver, 'flutter:setIsolateId', ['second']), {id: 'second'});
      assert.equal(driver.socket.isolateId, 'second');
    });

    it('forceGC collects the active isolate and rejects an unsuccessful response', async (t) => {
      let type = 'Success';
      const call = t.mock.fn(async (..._args: unknown[]) => ({type}));
      const driver = {socket: {isolateId: 'current', call}};
      await execute.call(driver, 'flutter:forceGC', []);
      assert.deepEqual(call.mock.calls[0].arguments, ['_collectAllGarbage', {isolateId: 'current'}]);
      type = 'Error';
      await assert.rejects(execute.call(driver, 'flutter:forceGC', []), /Could not forceGC/);
    });

    for (const supported of ['clearVMTimeline', '_clearVMTimeline']) {
      it(`clearTimeline succeeds when only ${supported} is available`, async () => {
        const driver = {
          socket: {
            call: async (name: string) => {
              if (name !== supported) {
                throw new Error('Method not found');
              }
              return {type: 'Success'};
            },
          },
        };
        await execute.call(driver, 'flutter:clearTimeline', []);
      });
    }
    it('clearTimeline rejects an unsuccessful VM response', async () => {
      await assert.rejects(
        execute.call({socket: {call: async () => ({type: 'Error'})}}, 'flutter:clearTimeline', []),
        /Could not clear timeline/,
      );
    });
  });

  it('reports unsupported operations for unknown commands and unrecognized prefixes', async () => {
    for (const command of ['flutter:missingCommand', 'checkHealth']) {
      await assert.rejects(execute.call({}, command, []), {
        constructor: errors.UnsupportedOperationError,
        error: 'unsupported operation',
        message: `Command not supported: "${command}"`,
      });
    }
  });

  describe('desktop Chromium dispatch', () => {
    it('uses the shared render tree handler', async () => {
      const {driver, calls} = recordElementCommands({tree: 'render tree'});
      assert.equal(await execute.call({...driver, desktopChromium: {}}, 'flutter:getRenderTree', []), 'render tree');
      assert.deepEqual(calls, [['get_render_tree']]);
    });

    for (const command of [
      'launchApp',
      'connectObservatoryWsUrl',
      'getVMInfo',
      'setIsolateId',
      'getIsolate',
      'clearTimeline',
    ]) {
      it(`rejects ${command} on Chromium`, async () => {
        await assert.rejects(
          execute.call({desktopChromium: {}}, `flutter:${command}`, []),
          errors.UnsupportedOperationError,
        );
      });
    }
  });

  describe('native desktop sessions', () => {
    for (const platformName of ['Mac', 'Windows']) {
      it(`attaches to the ${platformName} VM, reconnects, and detaches`, async (t) => {
        const isolateIds = ['isolates/1', 'isolates/2'];
        const server = await startVmServer(isolateIds);
        const uri = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;
        const driver = new FlutterDriver({}, true);
        t.after(async () => {
          if (driver.sessionId) {
            await driver.deleteSession();
          }
          await server.close();
        });
        await driver.createSession({
          alwaysMatch: {platformName, 'appium:automationName': 'Flutter', 'appium:observatoryWsUri': uri},
          firstMatch: [{}],
        });
        assert.equal(await driver.execute('flutter:getVMServiceUrl', []), uri);
        const socket = driver.socket!;
        assert.equal(socket.isolateId, 'isolates/1');
        await driver.execute('flutter:setIsolateId', ['2']);
        const dispose = t.mock.method(socket, 'dispose');
        await driver.execute('flutter:connectObservatoryWsUrl', []);
        assert.equal(dispose.mock.callCount(), 1);
        assert.notEqual(driver.socket, socket);
        assert.equal(driver.socket?.isolateId, 'isolates/2');
        isolateIds.pop();
        await driver.execute('flutter:connectObservatoryWsUrl', []);
        assert.equal(driver.socket?.isolateId, 'isolates/1');
        assert.deepEqual(await driver.getContexts(), ['FLUTTER']);
        await assert.rejects(driver.setContext('NATIVE_APP'), errors.UnsupportedOperationError);
        await assert.rejects(driver.executeCommand('execute', 'mobile:   setClipboard', []), {
          constructor: errors.UnsupportedOperationError,
          message: /mobile:setClipboard.*VM-only native desktop/,
        });
        await assert.rejects(driver.execute('flutter:launchApp', []), errors.UnsupportedOperationError);
        const detach = t.mock.method(driver.socket!, 'dispose');
        await driver.deleteSession();
        assert.equal(detach.mock.callCount(), 1);
        assert.equal(driver.connectedVmServiceUrl, null);
      });
    }

    for (const [input, optIn, expected] of [
      ['ws://localhost:4321/auth/ws', false, 'ws://127.0.0.1:4321/auth/ws'],
      ['ws://127.2.3.4/ws', false, 'ws://127.2.3.4/ws'],
      ['wss://[::1]/ws', false, 'wss://[::1]/ws'],
      ['ws://127.0.0.1.nip.io/ws', false, /remote_vm_service/],
      ['ws://[::ffff:127.0.0.1]/ws', false, /remote_vm_service/],
      ['ws://0.0.0.0/ws', false, /remote_vm_service/],
      ['ws://desktop.invalid/ws', true, 'ws://desktop.invalid/ws'],
      ['https://localhost/ws', true, /ws:\/\//],
      ['invalid URL', true, /ws:\/\//],
    ] as const) {
      it(`validates ${input} with remote access ${optIn ? 'enabled' : 'disabled'}`, () => {
        const driver = new FlutterDriver({}, true);
        driver.opts.automationName = 'Flutter';
        driver.allowInsecure = optIn ? ['flutter:remote_vm_service'] : [];
        const validate = () => nativeDesktopEndpoint(input, driver);
        if (typeof expected === 'string') {
          assert.equal(validate(), expected);
        } else {
          assert.throws(validate, expected);
        }
      });
    }

    it('requires server opt-in for a remote native VM endpoint', async () => {
      const driver = new FlutterDriver({}, true);
      await assert.rejects(
        driver.createSession({
          alwaysMatch: {platformName: 'Mac', 'appium:observatoryWsUri': 'ws://desktop.invalid/ws'},
          firstMatch: [{}],
        }),
        /remote_vm_service/,
      );
    });

    it('disposes a connection when VM discovery never replies', async (t) => {
      const server = new Server({host: '127.0.0.1', port: 0});
      await new Promise<void>((resolve) => server.once('listening', resolve));
      t.after(() => server.close());
      server.register('getVM', () => new Promise(() => {}), '/ws');
      const closed = new Promise<void>((resolve) =>
        server.wss.once('connection', (socket) => socket.once('close', resolve)),
      );
      const driver = new FlutterDriver({}, true);
      await assert.rejects(
        connectSocket.call(driver, `ws://127.0.0.1:${tcpPort(server.wss)}/ws`, {}, {setupTimeoutMs: 200}),
        /Cannot connect/,
      );
      await closed;
    });

    it('requests garbage collection and clears the native VM timeline', async (t) => {
      const call = t.mock.fn(async (method: string, _args?: object) => ({
        type: method === 'getAllocationProfile' ? 'AllocationProfile' : 'Success',
      }));
      const driver = {nativeDesktop: true, socket: {isolateId: 'isolates/1', call}};
      await execute.call(driver, 'flutter:forceGC', []);
      await execute.call(driver, 'flutter:clearTimeline', []);
      assert.deepEqual(
        call.mock.calls.map((call) => call.arguments),
        [['getAllocationProfile', {isolateId: 'isolates/1', gc: true}], ['clearVMTimeline']],
      );
    });
  });

  describe('customCommandExtension', () => {
    it('dispatches the selected extension with its arguments and returns its response', async () => {
      const sent: unknown[] = [];
      const driver = {
        log: {debug() {}},
        executeElementCommand,
        socket: {
          async executeSocketCommand(payload: unknown) {
            sent.push(payload);
            return {isError: false, response: {value: 'ready'}};
          },
        },
      };
      const command = 'readStatus';
      const result = await execute.call(driver, 'flutter:customCommandExtension', [
        {command, args: {widget: 'submit', command: 'other'}},
      ]);
      assert.deepEqual(result, {value: 'ready'});
      await execute.call(driver, 'flutter:customCommandExtension', [{command}]);
      assert.deepEqual(sent, [{command, widget: 'submit'}, {command}]);
    });

    it('propagates errors reported by the extension', async () => {
      const driver = {
        log: {debug() {}},
        executeElementCommand,
        socket: {executeSocketCommand: async () => ({isError: true, response: 'Unknown command readStatus'})},
      };
      await assert.rejects(
        execute.call(driver, 'flutter:customCommandExtension', [{command: 'readStatus'}]),
        /Unknown command readStatus/,
      );
    });

    it('rejects invalid command names and argument maps before dispatch', async () => {
      for (const params of [
        undefined,
        {},
        {command: ' '},
        {command: 'readStatus', args: []},
        {command: 'readStatus', args: null},
      ]) {
        await assert.rejects(execute.call({}, 'flutter:customCommandExtension', [params]), errors.InvalidArgumentError);
      }
    });
  });
  for (const [wait, scrollUntil] of [
    ['waitFor', 'scrollUntilVisible'],
    ['waitForTappable', 'scrollUntilTapable'],
  ] as const) {
    const options = {item: 'target', alignment: 0.5, dxScroll: 0, dyScroll: -60, durationMilliseconds: 50};

    it(`${scrollUntil} rejects invalid gesture options before waiting for the target`, async () => {
      const calls: string[] = [];
      const driver = {
        executeElementCommand: async (cmd: string) => calls.push(cmd),
      };
      for (const invalid of [
        {dyScroll: 0},
        {frequency: 'fast'},
        {durationMilliseconds: '50'},
        {waitTimeoutMilliseconds: 2_147_483_648},
      ]) {
        await assert.rejects(
          execute.call(driver, `flutter:${scrollUntil}`, ['list', {...options, ...invalid}]),
          errors.InvalidArgumentError,
        );
      }
      assert.deepEqual(calls, []);
    });

    it(`${scrollUntil} gives the native desktop finder time to settle before dragging`, async () => {
      const calls: string[] = [];
      const driver = {
        nativeDesktop: true,
        executeElementCommand: async (cmd: string) => {
          calls.push(cmd);
          if (cmd === wait) {
            await delay(10);
          }
        },
      };
      await execute.call(driver, `flutter:${scrollUntil}`, ['list', options]);
      assert.deepEqual(calls, [wait, 'scrollIntoView']);
    });

    it(`${scrollUntil} rechecks a native desktop finder after a drag`, async () => {
      const calls: string[] = [];
      const driver = {
        nativeDesktop: true,
        executeElementCommand: async (cmd: string) => {
          calls.push(cmd);
          if (calls.length === 1) {
            throw new errors.TimeoutError('Finder is not ready');
          }
        },
      };
      await execute.call(driver, `flutter:${scrollUntil}`, ['list', options]);
      assert.deepEqual(calls, [wait, 'scroll', wait, 'scrollIntoView']);
    });

    it(`${scrollUntil} skips a gesture longer than the remaining timeout`, async () => {
      const calls: string[] = [];
      const driver = {
        executeElementCommand: async (cmd: string) => {
          calls.push(cmd);
          await delay(cmd === 'scroll' ? 140 : 70);
        },
      };
      await assert.rejects(
        execute.call(driver, `flutter:${scrollUntil}`, ['list', {...options, waitTimeoutMilliseconds: 20}]),
        errors.TimeoutError,
      );
      assert.deepEqual(calls, [wait]);
    });

    it(`${scrollUntil} applies the remaining budget to alignment even if the VM stops replying`, async () => {
      const calls: {cmd: string; timeout?: number}[] = [];
      const driver = {
        executeElementCommand: async (cmd: string, _finder: string, args: {timeout?: number}) => {
          calls.push({cmd, timeout: args.timeout});
          await delay(cmd === 'scrollIntoView' ? 180 : 10);
        },
      };
      await assert.rejects(
        execute.call(driver, `flutter:${scrollUntil}`, ['list', {...options, waitTimeoutMilliseconds: 100}]),
        errors.TimeoutError,
      );
      const alignment = calls.find((c) => c.cmd === 'scrollIntoView');
      assert.ok(typeof alignment?.timeout === 'number' && alignment.timeout > 0 && alignment.timeout < 100);
      assert.ok(
        calls.some((c) => c.cmd === 'scroll' && typeof c.timeout === 'number' && c.timeout > 0 && c.timeout <= 100),
      );
    });

    it(`${scrollUntil} leaves the Flutter calls unbounded when the timeout is omitted`, async () => {
      const driver = {
        executeElementCommand: async (_cmd: string, _finder: string, args: object) => {
          assert.ok(!Object.hasOwn(args, 'timeout'));
          await delay(1);
        },
      };
      await execute.call(driver, `flutter:${scrollUntil}`, ['list', options]);
    });
  }

  describe('Dart VM command responses', () => {
    const EXPECTED_TEXT_INPUT_ACTIONS = [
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
    ];

    const noopLog = {info() {}, debug() {}, warn() {}, error() {}, errorWithException() {}};

    async function createConnectedDriver(
      t: TestContext,
      reply: () => unknown = () => ({isError: false, response: {}}),
    ) {
      const server = await startVmServer();
      const receivedCommands: unknown[] = [];
      server.register(
        'ext.flutter.driver',
        (params) => {
          receivedCommands.push(params);
          return reply();
        },
        '/ws',
      );
      const driver = {log: noopLog, executeElementCommand, socket: null as IsolateSocket | null};
      t.after(async () => {
        driver.socket?.dispose();
        for (const client of server.wss.clients) {
          client.terminate();
        }
        await server.close();
      });
      const url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;
      driver.socket = await connectSocket.call(driver, url, {isolateId: 'isolates/1'});
      assert.ok(driver.socket);
      return {driver, receivedCommands};
    }

    it('exports the exact Flutter TextInputAction enum values', () => {
      assert.deepEqual(TEXT_INPUT_ACTIONS, EXPECTED_TEXT_INPUT_ACTIONS);
    });

    const actionCases = EXPECTED_TEXT_INPUT_ACTIONS.map((action) => ({
      label: `sends ${action}`,
      command: 'flutter:sendTextInputAction',
      action,
    }));
    actionCases.push({
      label: 'accepts whitespace around the command',
      command: ' flutter: sendTextInputAction ',
      action: 'search',
    });
    for (const {label, command, action} of actionCases) {
      it(`sendTextInputAction ${label}`, {timeout: 5000}, async (t) => {
        const {driver, receivedCommands} = await createConnectedDriver(t);
        assert.deepEqual(await execute.call(driver, command, [action]), {});
        assert.deepEqual(receivedCommands, [{command: 'send_text_input_action', action, isolateId: 'isolates/1'}]);
      });
    }

    const circular: {self?: unknown} = {};
    circular.self = circular;
    const invalidCases = [
      {label: 'missing argument', args: []},
      {label: 'undefined', args: [undefined]},
      {label: 'null', args: [null]},
      {label: 'empty string', args: ['']},
      {label: 'unknown action', args: ['submit']},
      {label: 'uppercase', args: ['DONE']},
      {label: 'title case', args: ['Done']},
      {label: 'padded whitespace', args: [' done ']},
      {label: 'enum prefix', args: ['TextInputAction.done']},
      {label: 'number', args: [123]},
      {label: 'boolean', args: [true]},
      {label: 'object', args: [{action: 'done'}]},
      {label: 'symbol', args: [Symbol('done')]},
      {label: 'bigint', args: [123n]},
      {label: 'circular object', args: [circular]},
      {label: 'Object.prototype toString', args: ['toString']},
      {label: 'Object.prototype constructor', args: ['constructor']},
      {label: 'Object.prototype __proto__', args: ['__proto__']},
    ];

    for (const {label, args} of invalidCases) {
      it(`sendTextInputAction rejects ${label} before dispatch`, async () => {
        const {driver, calls} = recordElementCommands({});
        await assert.rejects(execute.call(driver, 'flutter:sendTextInputAction', args), (err) => {
          assert.ok(err instanceof errors.InvalidArgumentError);
          assert.equal(err.error, 'invalid argument');
          assert.equal(err.w3cStatus, 400);
          assert.match(err.message, /^Invalid text input action: .+/);
          assert.ok(err.message.endsWith(`Valid actions are: ${EXPECTED_TEXT_INPUT_ACTIONS.join(', ')}`));
          return true;
        });
        assert.deepEqual(calls, []);
      });
    }

    it('propagates Flutter Driver extension errors from the Dart VM', {timeout: 5000}, async (t) => {
      const {driver} = await createConnectedDriver(t, () => ({
        isError: true,
        response:
          'Uncaught extension error while executing send_text_input_action: Bad state: Unable to fulfill `FlutterDriver.sendTextInputAction`. Text emulation is disabled.',
      }));

      await assert.rejects(
        execute.call(driver, 'flutter:sendTextInputAction', ['done']),
        /Cannot execute command send_text_input_action, server response[\s\S]*Text emulation is disabled/,
      );
    });

    it('rejects when the Dart VM returns no response', async () => {
      const driver = {
        log: noopLog,
        executeElementCommand,
        socket: {
          executeSocketCommand: async () => undefined,
        },
      };

      await assert.rejects(
        execute.call(driver, 'flutter:sendTextInputAction', ['done']),
        /Cannot execute command send_text_input_action, no response from the Dart VM/,
      );
    });

    it('reports a Flutter finder deadline as a WebDriver timeout', async (t) => {
      const {driver} = await createConnectedDriver(t, () => ({
        isError: true,
        response: 'Timeout while executing waitFor: TimeoutException',
      }));
      const finder = Buffer.from(JSON.stringify({finderType: 'ByText', text: 'absent'})).toString('base64');
      await assert.rejects(
        execute.call(driver, 'flutter:scrollUntilVisible', [
          finder,
          {
            item: finder,
            dyScroll: -100,
            durationMilliseconds: 1000,
            waitTimeoutMilliseconds: 500,
          },
        ]),
        errors.TimeoutError,
      );
    });

    it('expires both unanswered scroll RPCs while the VM socket stays open', {timeout: 5000}, async (t) => {
      const {driver, receivedCommands} = await createConnectedDriver(t, () => new Promise(() => {}));
      const finder = Buffer.from(JSON.stringify({finderType: 'ByText', text: 'no VM reply'})).toString('base64');
      await assert.rejects(
        execute.call(driver, 'flutter:scrollUntilVisible', [
          finder,
          {
            item: finder,
            dyScroll: -20,
            durationMilliseconds: 1,
            waitTimeoutMilliseconds: 100,
          },
        ]),
        errors.TimeoutError,
      );
      assert.deepEqual(
        receivedCommands.map((entry: {command: string}) => entry.command),
        ['waitFor', 'scroll'],
      );
      // The caller's deadline and the transport timers can expire on successive event-loop turns.
      const socket = driver.socket!;
      const queue = (socket as unknown as {queue: Record<string, unknown>}).queue;
      const deadline = performance.now() + 1000;
      while (Object.keys(queue).length && performance.now() < deadline) {
        await delay(5);
      }
      assert.deepEqual(Object.keys(queue), []);
      assert.ok(socket.isConnected);
    });
  });

  describe('connectObservatoryWsUrl', () => {
    async function fixture(t: TestContext) {
      const server = await startVmServer();
      const port = tcpPort(server.wss);

      const monitor = new LogMonitor(new EventEmitter(), async () => true);
      const entry = (pid: number, remotePort: number): LogEntry => ({
        timestamp: Date.now(),
        level: 'I',
        message: `12-01 22:35:16.346  ${pid}  9000 I flutter : The Dart VM service is listening on http://127.0.0.1:${remotePort}/`,
      });
      const adb = {
        listAppProcessIds: async (pkg: string) => {
          assert.equal(pkg, 'com.example.test');
          return [1234];
        },
        forwardPort: async (_local: string, _remote: string) => {},
      };
      const driver = {
        internalCaps: {platformName: 'Android', appPackage: 'com.example.test', maxRetryCount: 1},
        log: {info() {}, debug() {}, error() {}},
        proxydriver: {adb},
        _logmon: monitor,
        socket: null as IsolateSocket | null,
        connectedVmServiceUrl: null as string | null,
      };
      t.after(async () => {
        driver.socket?.dispose();
        await server.close();
      });
      return {driver, monitor, adb, entry, port};
    }

    it('attaches to the running Android app using its buffered VM announcement', async (t) => {
      const {driver, monitor, entry, port} = await fixture(t);
      monitor.restoreLastMatch(entry(1234, port));
      await execute.call(driver, 'flutter:connectObservatoryWsUrl', []);
      assert.equal(driver.socket?.isolateId, 'isolates/1');
    });

    it('ignores a buffered announcement from a different Android process', async (t) => {
      const {driver, monitor, entry, port} = await fixture(t);
      monitor.restoreLastMatch(entry(4321, port));
      await assert.rejects(execute.call(driver, 'flutter:connectObservatoryWsUrl', []), /No observatory URL/);
    });

    it('keeps a new announcement received while trying the cached endpoint', async (t) => {
      const {driver, monitor, adb, entry, port} = await fixture(t);
      monitor.restoreLastMatch(entry(1234, 1));
      adb.forwardPort = async (_local, remote) => {
        if (remote === '1') {
          monitor.clearlastMatch();
          monitor.restoreLastMatch(entry(1234, port));
          throw new Error('Old endpoint unavailable');
        }
      };
      await execute.call(driver, 'flutter:connectObservatoryWsUrl', []);
      assert.equal(driver.connectedVmServiceUrl, `ws://127.0.0.1:${port}/ws`);
    });

    it('clears a buffered announcement when direct URL discovery requests fresh logs', async (t) => {
      const {driver, monitor, entry, port} = await fixture(t);
      monitor.restoreLastMatch(entry(1234, port));
      await assert.rejects(
        getObservatoryWsUri.call(driver, driver.proxydriver, driver.internalCaps, true),
        /No observatory URL/,
      );
      assert.equal(monitor.lastMatch, null);
    });
  });

  describe('launchApp', () => {
    it(
      'flutter:launchApp retains the VM service URL emitted during the Instruments launch',
      {timeout: 5000},
      async (t) => {
        const server = await startVmServer();
        const port = tcpPort(server.wss);

        const emitter = new EventEmitter();
        const logmon = new LogMonitor(emitter, async (entry) => Boolean(extractObservatoryUrl(entry))).start();
        const emitUrl = (url: string) =>
          emitter.emit('output', {
            timestamp: Date.now(),
            level: 'I',
            message: `flutter: The Dart VM service is listening on ${url}`,
          });
        const args = ['--verbose-logging'];
        const env = {TEST_MODE: 'true'};
        const launch = t.mock.fn(async () => {
          assert.equal(logmon.lastMatch, null, 'clear the old URL before starting the app');
          emitUrl(`http://127.0.0.1:${port}/`);
          await new Promise((resolve) => setImmediate(resolve));
        });
        const close = t.mock.fn(async () => {});
        const startDVTService = t.mock.fn(async () => ({processControl: {launch}, dvtService: {close}}));
        const driver = {
          log: {info() {}, debug() {}, warn() {}, error() {}},
          internalCaps: {platformName: 'iOS', maxRetryCount: 1, retryBackoffTime: 1},
          proxydriver: {
            isRealDevice: () => true,
            remoteXPCFacade: {
              createDevicePortForwarder: async () => ({on() {}, async start() {}, async stop() {}}),
              udid: 'session-udid',
              isTunnelTier: async () => true,
              requireTunnelService: async (_feature, operation) => operation({startDVTService}),
            },
          },
          _logmon: logmon,
          socket: null as IsolateSocket | null,
          connectedVmServiceUrl: null as string | null,
        };

        try {
          emitUrl('http://127.0.0.1:1/old=/');
          await new Promise((resolve) => setImmediate(resolve));

          await execute.call(driver, 'flutter:launchApp', ['com.example.app', {arguments: args, environment: env}]);

          assert.deepEqual(startDVTService.mock.calls[0].arguments, ['session-udid']);
          assert.deepEqual(launch.mock.calls[0].arguments, [
            {bundleId: 'com.example.app', arguments: args, environment: env, killExisting: true},
          ]);
          assert.equal(close.mock.callCount(), 1);
          assert.equal(driver.connectedVmServiceUrl, `ws://127.0.0.1:${port}/ws`);
          assert.equal(driver.socket?.isolateId, 'isolates/1');
        } finally {
          logmon.stop();
          driver.socket?.close();
          await server.close();
        }
      },
    );

    it('closes DVT and reports a launch failure before reconnecting', async (t) => {
      const close = t.mock.fn(async () => {});
      const driver = {
        proxydriver: {
          isRealDevice: () => true,
          remoteXPCFacade: {
            isTunnelTier: async () => true,
            requireTunnelService: async () => ({
              processControl: {
                async launch() {
                  throw new Error('launch failed');
                },
              },
              dvtService: {close},
            }),
          },
        },
      };
      await assert.rejects(execute.call(driver, 'flutter:launchApp', ['com.example.app']), /launch failed/);
      assert.equal(close.mock.callCount(), 1);
    });

    it('terminates before launching through XCTest on usbmux-only devices', async (t) => {
      const server = await startVmServer();
      const calls: unknown[][] = [];
      const driver = {
        log: {info() {}, debug() {}, warn() {}, error() {}},
        internalCaps: {platformName: 'iOS', observatoryWsUri: `ws://127.0.0.1:${tcpPort(server.wss)}/ws`},
        proxydriver: {
          isRealDevice: () => true,
          remoteXPCFacade: {isTunnelTier: async () => false},
          mobileTerminateApp: async (...args) => calls.push(['terminate', ...args]),
          mobileLaunchApp: async (...args) => calls.push(['launch', ...args]),
        },
        socket: null as IsolateSocket | null,
      };
      t.after(async () => {
        driver.socket?.close();
        await server.close();
      });
      const options = {arguments: ['--flag'], environment: {TEST_MODE: 'true'}};
      await execute.call(driver, 'flutter:launchApp', ['com.example.app', options]);
      assert.deepEqual(calls, [
        ['terminate', 'com.example.app'],
        ['launch', 'com.example.app', options.arguments, options.environment],
      ]);
      assert.equal(driver.socket?.isolateId, 'isolates/1');
    });
  });
  it('loads the ESM finder from the ESM driver', async (t) => {
    const driver = new FlutterDriver({}, false);
    const dispatch = t.mock.method(driver, 'executeElementCommand', async () => ({}));
    await execute.call(driver, 'flutter:assertVisible', [{key: 'example'}]);

    const [command, finder, options] = dispatch.mock.calls[0].arguments;
    assert.ok(finder);
    assert.equal(command, 'waitFor');
    assert.deepEqual(JSON.parse(Buffer.from(finder, 'base64url').toString()), {
      finderType: 'ByValueKey',
      keyValueString: 'example',
      keyValueType: 'String',
    });
    assert.deepEqual(options, {timeout: 5000, visible: true});
  });

  describe('additional execute command mappings', () => {
    const finder = 'finder-b64';

    it('maps getLayerTree with optional timeout', async () => {
      const {driver, calls} = recordElementCommands({tree: 'layer-tree'});
      assert.equal(await execute.call(driver, 'flutter:getLayerTree', []), 'layer-tree');
      assert.equal(await execute.call(driver, 'flutter:getLayerTree', [1500]), 'layer-tree');
      assert.deepEqual(calls, [
        ['get_layer_tree', '', {timeout: undefined}],
        ['get_layer_tree', '', {timeout: 1500}],
      ]);
    });

    for (const [command, offsetType] of [
      ['getBottomLeft', 'bottomLeft'],
      ['getBottomRight', 'bottomRight'],
      ['getCenter', 'center'],
      ['getTopLeft', 'topLeft'],
      ['getTopRight', 'topRight'],
    ] as const) {
      it(`maps ${command} to get_offset (${offsetType})`, async () => {
        const point = {dx: 12, dy: 34};
        const {driver, calls} = recordElementCommands(point);
        assert.deepEqual(await execute.call(driver, `flutter:${command}`, [finder]), point);
        assert.deepEqual(calls, [['get_offset', finder, {offsetType}]]);
      });
    }

    it('setSemantics validates boolean input and returns changedState', async () => {
      const {driver, calls} = recordElementCommands({changedState: true});
      assert.equal(await execute.call(driver, 'flutter:setSemantics', [true, 500]), true);
      assert.equal(await execute.call(driver, 'flutter:setSemantics', [false]), true);
      assert.deepEqual(calls, [
        ['set_semantics', '', {enabled: true, timeout: 500}],
        ['set_semantics', '', {enabled: false, timeout: undefined}],
      ]);

      for (const invalid of [undefined, null, 'true', 1, {}]) {
        await assert.rejects(execute.call(driver, 'flutter:setSemantics', [invalid]), errors.InvalidArgumentError);
      }
      assert.equal(calls.length, 2);
    });

    it('waitUntilNoTransientCallbacks forwards optional timeout', async () => {
      const {driver, calls} = recordElementCommands({ok: true});
      await execute.call(driver, 'flutter:waitUntilNoTransientCallbacks', []);
      await execute.call(driver, 'flutter:waitUntilNoTransientCallbacks', [2500]);
      assert.deepEqual(calls, [
        ['waitForCondition', '', {conditionName: 'NoTransientCallbacksCondition', timeout: undefined}],
        ['waitForCondition', '', {conditionName: 'NoTransientCallbacksCondition', timeout: 2500}],
      ]);
    });

    it('dispatches forceGC and clipboard execute commands on desktop Chromium', async (t) => {
      const collectGarbage = t.mock.fn(async () => {});
      const clipboard = t.mock.fn(async (..._args: unknown[]) => 'Y2xpcA==');
      const driver = {desktopChromium: {collectGarbage, clipboard}};

      await execute.call(driver, 'flutter:forceGC', []);
      assert.equal(collectGarbage.mock.callCount(), 1);

      assert.equal(await execute.call(driver, 'flutter:getClipboard', ['plaintext']), 'Y2xpcA==');
      assert.equal(await execute.call(driver, 'flutter:setClipboard', ['aGVsbG8=', 'plaintext']), 'Y2xpcA==');
      assert.deepEqual(
        clipboard.mock.calls.map((c) => c.arguments),
        [['plaintext'], ['plaintext', 'aGVsbG8=']],
      );

      await assert.rejects(
        execute.call(driver, 'flutter:setClipboard', [123, 'plaintext']),
        errors.InvalidArgumentError,
      );
    });
  });

  describe('scroll and assertion helpers', () => {
    const encodeFinder = (payload: Record<string, unknown>) =>
      Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const finder = encodeFinder({finderType: 'ByValueKey', keyValueString: 'list', keyValueType: 'String'});
    const item = encodeFinder({finderType: 'ByText', text: 'Target'});

    it('scroll validates numeric args, rejects zero delta, and forwards explicit timeout/frequency', async () => {
      const {driver, calls} = recordElementCommands({ok: true});
      await scroll(
        driver as unknown as FlutterDriver,
        finder,
        {dx: 0, dy: -120, durationMilliseconds: 40, frequency: 30},
        500,
      );
      assert.deepEqual(calls, [
        ['scroll', finder, {dx: 0, dy: -120, duration: 40_000, frequency: 30, timeout: 500}, 500],
      ]);

      const invalidCases: Array<Parameters<typeof scroll>[2]> = [
        {dx: 0, dy: 0, durationMilliseconds: 10},
        {dx: '10' as unknown as number, dy: 0, durationMilliseconds: 10},
        {dx: 0, dy: '10' as unknown as number, durationMilliseconds: 10},
        {dx: 10, dy: 0, durationMilliseconds: '10' as unknown as number},
        {dx: 10, dy: 0, durationMilliseconds: 10, frequency: '60' as unknown as number},
      ];
      for (const opts of invalidCases) {
        await assert.rejects(scroll(driver as unknown as FlutterDriver, finder, opts), errors.InvalidArgumentError);
      }
      assert.equal(calls.length, 1);
    });

    it('longTap applies defaults and validates numeric options', async () => {
      const {driver, calls} = recordElementCommands({});
      await executeLongTap(driver as unknown as FlutterDriver, finder, {durationMilliseconds: 250, frequency: 45});
      assert.deepEqual(calls, [['scroll', finder, {dx: 0, dy: 0, duration: 250_000, frequency: 45}]]);

      await assert.rejects(
        executeLongTap(driver as unknown as FlutterDriver, finder, {
          durationMilliseconds: '250' as unknown as number,
        }),
        errors.InvalidArgumentError,
      );
      await assert.rejects(
        executeLongTap(driver as unknown as FlutterDriver, finder, {
          durationMilliseconds: 250,
          frequency: '30' as unknown as number,
        }),
        errors.InvalidArgumentError,
      );
    });

    it('scrollIntoView defaults alignment to 0, omits undefined timeout, and validates types', async () => {
      const {driver, calls} = recordElementCommands({});
      await scrollIntoView(driver as unknown as FlutterDriver, finder, {} as {alignment: number});
      await scrollIntoView(driver as unknown as FlutterDriver, finder, {alignment: 0.25, timeout: 300}, 300);
      assert.deepEqual(calls, [
        ['scrollIntoView', finder, {alignment: 0}, undefined],
        ['scrollIntoView', finder, {alignment: 0.25, timeout: 300}, 300],
      ]);

      await assert.rejects(
        scrollIntoView(driver as unknown as FlutterDriver, finder, {alignment: 'top' as unknown as number}),
        errors.InvalidArgumentError,
      );
      await assert.rejects(
        scrollIntoView(driver as unknown as FlutterDriver, finder, {
          alignment: 0,
          timeout: '100' as unknown as number,
        }),
        errors.InvalidArgumentError,
      );
    });

    it('scrollUntilVisible retries transient gesture errors until the finder resolves', async () => {
      let resolveTarget!: () => void;
      let scrollAttempts = 0;
      const cmds: string[] = [];
      const driver = {
        async executeElementCommand(cmd: string) {
          cmds.push(cmd);
          if (cmd === 'waitFor') {
            return await new Promise<void>((resolve) => {
              resolveTarget = resolve;
            });
          }
          if (cmd === 'scroll') {
            scrollAttempts += 1;
            if (scrollAttempts === 1) {
              throw new Error('transient scroll failure');
            }
            resolveTarget();
            return {};
          }
          return {aligned: true};
        },
      } as unknown as FlutterDriver;

      const result = await scrollUntilVisible(driver, finder, {
        item,
        alignment: 0.5,
        dyScroll: -80,
        durationMilliseconds: 10,
        waitTimeoutMilliseconds: 1000,
      });
      assert.deepEqual(result, {aligned: true});
      assert.equal(scrollAttempts, 2);
      assert.equal(cmds[0], 'waitFor');
      assert.equal(cmds.at(-1), 'scrollIntoView');
    });

    it('scrollUntilTapable aligns the target and validates gesture options and viewport dimensions on desktop Chromium', async (t) => {
      const elementCalls: unknown[][] = [];
      const desktopChromium = {
        viewportSize: t.mock.fn(async () => [400, 800] as [number, number]),
        execute: t.mock.fn(async (payload: Record<string, unknown>) => {
          assert.equal(payload.command, 'waitForTappable');
          assert.equal(payload.finderType, 'ByText');
          return {isError: false, response: {}};
        }),
      };
      const driver = {
        desktopChromium,
        async executeElementCommand(cmd: string, el: string, args: unknown) {
          elementCalls.push([cmd, el, args]);
          if (cmd === 'get_offset') {
            return {dx: 200, dy: 400};
          }
          return {done: true};
        },
      } as unknown as FlutterDriver;

      const res = await scrollUntilTapable(driver, finder, {
        item,
        alignment: 0.2,
        dyScroll: -100,
        durationMilliseconds: 100,
        frequency: 60,
        waitTimeoutMilliseconds: 5000,
      });
      assert.deepEqual(res, {done: true});
      assert.equal(elementCalls.length, 2);
      assert.equal(elementCalls[0][0], 'get_offset');
      assert.equal(elementCalls[1][0], 'scrollIntoView');
      assert.equal(elementCalls[1][1], item);
      assert.equal((elementCalls[1][2] as {alignment: number}).alignment, 0.2);

      await assert.rejects(
        scrollUntilTapable(driver, finder, {item, dyScroll: -50, durationMilliseconds: -1}),
        errors.InvalidArgumentError,
      );
      await assert.rejects(
        scrollUntilTapable(driver, finder, {item, dyScroll: -50, frequency: 0}),
        errors.InvalidArgumentError,
      );

      desktopChromium.viewportSize.mock.mockImplementationOnce(async () => null as unknown as [number, number]);
      await assert.rejects(scrollUntilTapable(driver, finder, {item, dyScroll: -50}), /viewport dimensions/);
    });

    it('assertion helpers serialize object FinderInput variants and reject invalid inputs', async () => {
      const {driver, calls} = recordElementCommands({});
      const flutterDriver = driver as unknown as FlutterDriver;
      const rawFinder = {finderType: 'ByType', type: 'ElevatedButton'} as unknown as FinderInput;

      await assertVisible(flutterDriver, {getRawFinder: () => rawFinder as never}, 200);
      await assertNotVisible(flutterDriver, rawFinder, 300);
      await assertTappable(flutterDriver, {text: 'Submit'}, 500);
      await assertTappable(flutterDriver, {label: 'Help tooltip'}, 600);

      assert.equal(calls.length, 4);
      assert.deepEqual(JSON.parse(Buffer.from(calls[0][1] as string, 'base64').toString()), rawFinder);
      assert.deepEqual(JSON.parse(Buffer.from(calls[1][1] as string, 'base64').toString()), rawFinder);
      assert.deepEqual(JSON.parse(Buffer.from(calls[2][1] as string, 'base64url').toString()), {
        finderType: 'ByText',
        text: 'Submit',
      });
      assert.deepEqual(JSON.parse(Buffer.from(calls[3][1] as string, 'base64url').toString()), {
        finderType: 'ByTooltipMessage',
        text: 'Help tooltip',
      });

      for (const invalid of [null, undefined, 42, {}, {unknown: 'x'}]) {
        await assert.rejects(assertVisible(flutterDriver, invalid as never, 100), errors.InvalidArgumentError);
      }
    });
  });

  describe('gesture commands', () => {
    function createGestureDriver(options: {desktopChromium?: object} = {}) {
      const {driver: baseDriver, calls} = recordElementCommands({ok: true});
      const driver = {
        ...baseDriver,
        desktopChromium: options.desktopChromium,
        click,
        tapEl,
        tap,
        longTap,
        performTouch,
      } as unknown as FlutterDriver;
      return {driver, calls};
    }

    it('click and tapEl dispatch tap / longPress on mobile and scroll longClick on desktop Chromium', async () => {
      const mobile = createGestureDriver();
      await mobile.driver.click('el-1');
      await mobile.driver.tapEl('el-2', true);
      assert.deepEqual(mobile.calls, [
        ['tap', 'el-1'],
        ['longPress', 'el-2'],
      ]);

      const desktop = createGestureDriver({desktopChromium: {}});
      await desktop.driver.tapEl('el-3', false);
      await desktop.driver.tapEl('el-4', true);
      assert.deepEqual(desktop.calls, [
        ['tap', 'el-3'],
        ['scroll', 'el-4', {dx: 0, dy: 0, duration: 1_000_000, frequency: 60}],
      ]);
    });

    it('performTouch routes all supported touch gesture sequences and ignores unknown ones', async () => {
      const {driver, calls} = createGestureDriver();

      await driver.performTouch([
        {action: 'longPress', options: {element: 'e1'}},
        {action: 'wait', options: {ms: 750}},
        {action: 'release', options: {}},
      ]);
      await driver.performTouch([
        {action: 'press', options: {element: 'e2'}},
        {action: 'release', options: {}},
      ]);
      await driver.performTouch([
        {action: 'longPress', options: {element: 'e3'}},
        {action: 'release', options: {}},
      ]);
      await driver.performTouch([{action: 'tap', options: {element: 'e4'}}]);
      await driver.performTouch([{action: 'longPress', options: {element: 'e5'}}]);
      await driver.performTouch([{action: 'moveTo', options: {x: 1, y: 2}}]);

      assert.deepEqual(calls, [
        ['scroll', 'e1', {dx: 0, dy: 0, duration: 750_000, frequency: 30}],
        ['tap', 'e2'],
        ['scroll', 'e3', {dx: 0, dy: 0, duration: 10_000_000, frequency: 30}],
        ['tap', 'e4'],
        ['scroll', 'e5', {dx: 0, dy: 0, duration: 10_000_000, frequency: 30}],
      ]);
    });
  });

  describe('context switching and proxy routing', () => {
    it('getCurrentContext and getContexts combine native contexts with FLUTTER', async () => {
      const withoutProxy = {
        currentContext: FLUTTER_CONTEXT_NAME,
        proxydriver: null,
      } as unknown as FlutterDriver;
      assert.equal(await getCurrentContext.call(withoutProxy), FLUTTER_CONTEXT_NAME);
      assert.deepEqual(await getContexts.call(withoutProxy), [FLUTTER_CONTEXT_NAME]);

      const withProxy = {
        currentContext: NATIVE_CONTEXT_NAME,
        proxydriver: {
          getContexts: async () => [NATIVE_CONTEXT_NAME, 'WEBVIEW_1'],
        },
      } as unknown as FlutterDriver;
      assert.equal(await getCurrentContext.call(withProxy), NATIVE_CONTEXT_NAME);
      assert.deepEqual(await getContexts.call(withProxy), [NATIVE_CONTEXT_NAME, 'WEBVIEW_1', FLUTTER_CONTEXT_NAME]);
    });

    it('setContext switches downstream context, manages proxyWebViewActive, and rejects non-FLUTTER on Chromium', async () => {
      const downstreamCalls: string[] = [];
      const driver = {
        currentContext: FLUTTER_CONTEXT_NAME,
        proxyWebViewActive: false,
        proxydriver: {
          async setContext(ctx: string) {
            downstreamCalls.push(ctx);
          },
        },
      } as unknown as FlutterDriver;

      await setContext.call(driver, 'WEBVIEW_1');
      assert.equal(await getCurrentContext.call(driver), 'WEBVIEW_1');
      assert.equal(driver.proxyWebViewActive, true);

      await setContext.call(driver, FLUTTER_CONTEXT_NAME);
      assert.equal(await getCurrentContext.call(driver), FLUTTER_CONTEXT_NAME);
      assert.equal(driver.proxyWebViewActive, false);

      await setContext.call(driver, NATIVE_CONTEXT_NAME);
      assert.equal(await getCurrentContext.call(driver), NATIVE_CONTEXT_NAME);
      assert.equal(driver.proxyWebViewActive, false);

      assert.deepEqual(downstreamCalls, ['WEBVIEW_1', NATIVE_CONTEXT_NAME, NATIVE_CONTEXT_NAME]);

      const desktopDriver = {
        currentContext: FLUTTER_CONTEXT_NAME,
        proxyWebViewActive: false,
        desktopChromium: {},
        proxydriver: null,
      } as unknown as FlutterDriver;
      await setContext.call(desktopDriver, FLUTTER_CONTEXT_NAME);
      assert.equal(await getCurrentContext.call(desktopDriver), FLUTTER_CONTEXT_NAME);
      await assert.rejects(setContext.call(desktopDriver, NATIVE_CONTEXT_NAME), errors.UnsupportedOperationError);
      await assert.rejects(setContext.call(desktopDriver, 'WEBVIEW_1'), errors.UnsupportedOperationError);
    });

    it('driverShouldDoProxyCmd only proxies non-context commands outside FLUTTER context', () => {
      const driver = {
        currentContext: FLUTTER_CONTEXT_NAME,
        proxydriver: null as unknown,
      } as unknown as FlutterDriver;

      assert.equal(driverShouldDoProxyCmd.call(driver, 'findElement'), false);

      driver.proxydriver = {} as FlutterDriver['proxydriver'];
      assert.equal(driverShouldDoProxyCmd.call(driver, 'findElement'), false);

      (driver as unknown as {currentContext: string}).currentContext = NATIVE_CONTEXT_NAME;
      assert.equal(driverShouldDoProxyCmd.call(driver, 'getCurrentContext'), false);
      assert.equal(driverShouldDoProxyCmd.call(driver, 'setContext'), false);
      assert.equal(driverShouldDoProxyCmd.call(driver, 'getContexts'), false);
      assert.equal(driverShouldDoProxyCmd.call(driver, 'findElement'), true);
    });
  });

  describe('element text and screenshot commands', () => {
    it('getText returns text, setValue clicks before entering joined text, and clear sends empty text', async () => {
      const events: unknown[][] = [];
      const driver = {
        async click(el: string) {
          events.push(['click', el]);
        },
        async executeElementCommand(cmd: string, el: string, args?: unknown) {
          events.push(['exec', cmd, el, args]);
          if (cmd === 'get_text') {
            return {text: 'hello flutter'};
          }
          return {};
        },
        setValue,
      } as unknown as FlutterDriver;

      assert.equal(await getText.call(driver, 'el-text'), 'hello flutter');
      await setValue.call(driver, 'abc', 'el-input');
      await setValue.call(driver, ['f', 'o', 'o'] as unknown as [string], 'el-input');
      await clear.call(driver, 'el-input');

      assert.deepEqual(events, [
        ['exec', 'get_text', 'el-text', undefined],
        ['click', 'el-input'],
        ['exec', 'enter_text', '', {text: 'abc'}],
        ['click', 'el-input'],
        ['exec', 'enter_text', '', {text: 'foo'}],
        ['click', 'el-input'],
        ['exec', 'enter_text', '', {text: ''}],
      ]);

      await assert.rejects(setValue.call(driver, 123 as unknown as string, 'el-input'), errors.InvalidArgumentError);
    });

    it('getScreenshot routes to desktop Chromium or Dart VM _flutter.screenshot', async (t) => {
      const screenshot = t.mock.fn(async () => 'chrome-png-b64');
      const desktopDriver = {desktopChromium: {screenshot}} as unknown as FlutterDriver;
      assert.equal(await getScreenshot.call(desktopDriver), 'chrome-png-b64');
      assert.equal(screenshot.mock.callCount(), 1);

      const call = t.mock.fn(async (method: string) => {
        assert.equal(method, '_flutter.screenshot');
        return {screenshot: 'vm-png-b64'};
      });
      const vmDriver = {socket: {call}} as unknown as FlutterDriver;
      assert.equal(await getScreenshot.call(vmDriver), 'vm-png-b64');
      assert.equal(call.mock.callCount(), 1);
    });
  });
});
