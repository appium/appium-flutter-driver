import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {describe, it, type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {INSTRUMENT_CHANNEL, services} from 'appium-ios-device';
import {errors} from 'appium/driver.js';
import {Server} from 'rpc-websockets';

import {execute, TEXT_INPUT_ACTIONS} from '../build/lib/commands/execute.js';
import {FlutterDriver} from '../build/lib/driver.js';
import {getObservatoryWsUri} from '../build/lib/sessions/android.js';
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
        const driver = {
          log: {info() {}, debug() {}, warn() {}, error() {}},
          internalCaps: {platformName: 'iOS', udid: 'test-udid', maxRetryCount: 1, retryBackoffTime: 1},
          proxydriver: {isRealDevice: () => false},
          _logmon: logmon,
          socket: null as IsolateSocket | null,
          connectedVmServiceUrl: null as string | null,
        };
        const args = ['--verbose-logging'];
        const env = {TEST_MODE: 'true'};
        const callChannel = t.mock.fn(async () => {
          assert.equal(logmon.lastMatch, null, 'clear the old URL before starting the app');
          emitUrl(`http://127.0.0.1:${port}/`);
          await new Promise((resolve) => setImmediate(resolve));
        });
        const close = t.mock.fn();
        const startInstrumentService = t.mock.method(services, 'startInstrumentService', async () => ({
          callChannel,
          close,
        }));

        try {
          emitUrl('http://127.0.0.1:1/old=/');
          await new Promise((resolve) => setImmediate(resolve));

          await execute.call(driver, 'flutter:launchApp', ['com.example.app', {arguments: args, environment: env}]);

          assert.deepEqual(startInstrumentService.mock.calls[0].arguments, ['test-udid']);
          assert.deepEqual(callChannel.mock.calls[0].arguments, [
            INSTRUMENT_CHANNEL.PROCESS_CONTROL,
            'launchSuspendedProcessWithDevicePath:bundleIdentifier:environment:arguments:options:',
            '',
            'com.example.app',
            env,
            args,
            {StartSuspendedKey: 0, KillExisting: 1},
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
});
