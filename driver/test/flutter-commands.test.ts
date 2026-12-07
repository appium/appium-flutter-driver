import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {after, before, beforeEach, describe, it, type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {INSTRUMENT_CHANNEL, services} from 'appium-ios-device';
import {errors} from 'appium/driver.js';
import {Server} from 'rpc-websockets';

import {execute, TEXT_INPUT_ACTIONS} from '../build/lib/commands/execute.js';
import {FlutterDriver} from '../build/lib/driver.js';
import {getObservatoryWsUri} from '../build/lib/sessions/android.js';
import type {IsolateSocket} from '../build/lib/sessions/isolate_socket.js';
import {LogMonitor, type LogEntry} from '../build/lib/sessions/log-monitor.js';
import {connectSocket, executeElementCommand, extractObservatoryUrl} from '../build/lib/sessions/observatory.js';
import {tcpPort} from './server.js';

describe('Flutter commands', () => {
  describe('element commands', () => {
    const finder = 'item';
    const response = {tree: 'render tree', status: 'ok', id: 42};
    const cases: [string, unknown[], unknown[], unknown][] = [
      ['checkHealth', [], ['get_health'], 'ok'],
      ['getRenderTree', [], ['get_render_tree'], 'render tree'],
      ['getSemanticsId', [finder], ['get_semantics_id', finder], 42],
      ['getOffset', [finder, {offsetType: 'center'}], ['get_offset', finder, {offsetType: 'center'}], response],
      ['waitForCondition', ['myCondition'], ['waitForCondition', '', {conditionName: 'myCondition'}], response],
      ['waitForFirstFrame', [], ['waitForCondition', '', {conditionName: 'FirstFrameRasterizedCondition'}], response],
      ['clickElement', [finder], ['tap', finder, {timeout: 1000}], response],
      ['clickElement', [finder, {timeout: 0}], ['tap', finder, {timeout: 0}], response],
      ['longTap', [finder, {}], ['scroll', finder, {dx: 0, dy: 0, duration: 1000000, frequency: 60}], response],
      [
        'scroll',
        [finder, {dx: -5, dy: 10, durationMilliseconds: 25}],
        ['scroll', finder, {dx: -5, dy: 10, duration: 25000, frequency: 60}, undefined],
        response,
      ],
      [
        'scrollIntoView',
        [finder, {alignment: 0.5, timeout: 250}],
        ['scrollIntoView', finder, {alignment: 0.5, timeout: 250}, undefined],
        response,
      ],
    ];
    for (const [command, args, expected, result] of cases) {
      it(`${command} dispatches ${JSON.stringify(expected)}`, async (t) => {
        const dispatch = t.mock.fn(async (..._args: unknown[]) => response);
        assert.equal(await execute.call({executeElementCommand: dispatch}, `flutter:${command}`, args), result);
        assert.deepEqual(
          dispatch.mock.calls.map((call) => call.arguments),
          [expected],
        );
      });
    }

    for (const [command, diagnosticsType] of [
      ['getRenderObjectDiagnostics', 'renderObject'],
      ['getWidgetDiagnostics', 'widget'],
    ]) {
      it(`${command} applies defaults and honors explicit options`, async (t) => {
        const dispatch = t.mock.fn(async (..._args: unknown[]) => response);
        const driver = {executeElementCommand: dispatch};
        for (const args of [[finder], [finder, {includeProperties: false, subtreeDepth: 2}]]) {
          assert.equal(await execute.call(driver, `flutter:${command}`, args), response);
        }
        assert.deepEqual(
          dispatch.mock.calls.map((call) => call.arguments),
          [
            ['get_diagnostics_tree', finder, {diagnosticsType, includeProperties: true, subtreeDepth: 0}],
            ['get_diagnostics_tree', finder, {diagnosticsType, includeProperties: false, subtreeDepth: 2}],
          ],
        );
      });
    }

    for (const command of ['waitFor', 'waitForAbsent', 'waitForTappable']) {
      it(`${command} returns the finder and validates the optional timeout`, async (t) => {
        const dispatch = t.mock.fn(async (..._args: unknown[]) => response);
        const driver = {executeElementCommand: dispatch};
        for (const args of [[finder], [finder, 0]]) {
          assert.equal(await execute.call(driver, `flutter:${command}`, args), finder);
        }
        await assert.rejects(execute.call(driver, `flutter:${command}`, [finder, 'slow']), errors.InvalidArgumentError);
        assert.deepEqual(
          dispatch.mock.calls.map((call) => call.arguments),
          [
            [command, finder, {}, undefined],
            [command, finder, {timeout: 0}, undefined],
          ],
        );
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

  describe('socket commands', () => {
    const drag = {startX: '1', startY: '2', endX: '3', endY: '4', duration: '50'};
    const cases: [string, unknown[], object][] = [
      ['setTextEntryEmulation', [false], {command: 'set_text_entry_emulation', enabled: false}],
      ['enterText', ['hello'], {command: 'enter_text', text: 'hello'}],
      ['requestData', ['status'], {command: 'request_data', message: 'status'}],
      ['setFrameSync', [false, 25], {command: 'set_frame_sync', enabled: false, timeout: 25}],
      ['dragAndDropWithCommandExtension', [drag], {command: 'dragAndDropWithCommandExtension', ...drag}],
      ['getTextWithCommandExtension', [{findBy: 'key'}], {command: 'getTextWithCommandExtension', findBy: 'key'}],
    ];
    for (const [command, args, payload] of cases) {
      it(`${command} sends the expected payload and returns the socket response`, async (t) => {
        const result = {response: 'received'};
        const send = t.mock.fn(async (_payload: unknown) => result);
        assert.equal(await execute.call({socket: {executeSocketCommand: send}}, `flutter:${command}`, args), result);
        assert.deepEqual(
          send.mock.calls.map((call) => call.arguments),
          [[payload]],
        );
      });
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

  it('rejects an unknown command or a missing flutter prefix', async () => {
    for (const command of ['flutter:missingCommand', 'checkHealth']) {
      await assert.rejects(execute.call({}, command, []), /Command not supported/);
    }
  });

  it('limits desktop Chrome dispatch to waitFor and clickElement', async (t) => {
    const dispatch = t.mock.fn(async (..._args: unknown[]) => 'tapped');
    const driver = {desktopChrome: true, executeElementCommand: dispatch};
    await assert.rejects(execute.call(driver, 'flutter:getRenderTree', []), errors.UnsupportedOperationError);
    assert.equal(await execute.call(driver, 'flutter:waitFor', ['item']), 'item');
    assert.equal(await execute.call(driver, 'flutter:clickElement', ['item']), 'tapped');
    assert.equal(dispatch.mock.callCount(), 2);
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

    it(`${wait}: rejects invalid gesture options before waiting for the target`, async () => {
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

    it(`${wait}: skips a gesture longer than the remaining timeout`, async () => {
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

    it(`${wait}: applies the remaining budget to alignment even if the VM stops replying`, async () => {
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

    it(`${wait}: leaves the Flutter calls unbounded when the timeout is omitted`, async () => {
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

    let server: Server;
    let url: string;
    let receivedCommands: unknown[] = [];
    let nextResponse: {isError: boolean; response: string} | undefined;
    const sockets: IsolateSocket[] = [];

    before(async () => {
      server = new Server({host: '127.0.0.1', port: 0});
      await new Promise<void>((resolve) => server.on('listening', resolve));
      url = `ws://127.0.0.1:${tcpPort(server.wss)}/ws`;

      server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');
      server.register(
        'ext.flutter.driver',
        (params) => {
          receivedCommands.push(params);
          if (params.text === 'no VM reply') {
            return new Promise(() => {});
          }
          if (nextResponse) {
            const response = nextResponse;
            nextResponse = undefined;
            return response;
          }
          return {isError: false, response: {}};
        },
        '/ws',
      );
    });

    beforeEach(() => {
      receivedCommands = [];
      nextResponse = undefined;
    });

    after(async () => {
      for (const socket of sockets) {
        socket.dispose();
      }
      for (const client of server.wss.clients) {
        client.terminate();
      }
      await server.close();
    });

    async function createConnectedDriver() {
      const driver = {
        log: noopLog,
        executeElementCommand,
        socket: null as IsolateSocket | null,
      };
      driver.socket = await connectSocket.call(driver, url, {isolateId: 'isolates/1'});
      assert.ok(driver.socket);
      sockets.push(driver.socket);
      return driver;
    }

    it('exports the exact Flutter TextInputAction enum values', () => {
      assert.deepEqual(TEXT_INPUT_ACTIONS, EXPECTED_TEXT_INPUT_ACTIONS);
    });

    it(
      'sends send_text_input_action with the exact payload for every valid TextInputAction',
      {timeout: 5000},
      async () => {
        const driver = await createConnectedDriver();

        for (const action of EXPECTED_TEXT_INPUT_ACTIONS) {
          const result = await execute.call(driver, 'flutter:sendTextInputAction', [action]);
          assert.deepEqual(result, {});
        }

        assert.deepEqual(
          receivedCommands,
          EXPECTED_TEXT_INPUT_ACTIONS.map((action) => ({
            command: 'send_text_input_action',
            action,
            isolateId: 'isolates/1',
          })),
        );
      },
    );

    it('supports whitespace around the flutter: command prefix', {timeout: 5000}, async () => {
      const driver = await createConnectedDriver();

      const result = await execute.call(driver, ' flutter: sendTextInputAction ', ['search']);

      assert.deepEqual(result, {});
      assert.deepEqual(receivedCommands, [
        {
          command: 'send_text_input_action',
          action: 'search',
          isolateId: 'isolates/1',
        },
      ]);
    });

    it('rejects missing or invalid actions without sending a Dart VM command', async () => {
      const circular: {self?: unknown} = {};
      circular.self = circular;

      let socketCalled = false;
      const driver = {
        log: noopLog,
        executeElementCommand: async () => {
          socketCalled = true;
          return {};
        },
      };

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
        await assert.rejects(
          execute.call(driver, 'flutter:sendTextInputAction', args),
          (err) => {
            assert.ok(err instanceof errors.InvalidArgumentError, `expected InvalidArgumentError for ${label}`);
            assert.equal(err.error, 'invalid argument', `expected W3C invalid argument error code for ${label}`);
            assert.equal(err.w3cStatus, 400, `expected HTTP 400 status for ${label}`);
            assert.match(
              err.message,
              /Invalid text input action: .+\. Valid actions are: none, unspecified, done, go, search, send, next, previous, continueAction, join, route, emergencyCall, newline/,
            );
            return true;
          },
          `expected rejection for ${label}`,
        );
      }

      assert.equal(socketCalled, false);
    });

    it('propagates Flutter Driver extension errors from the Dart VM', {timeout: 5000}, async () => {
      const driver = await createConnectedDriver();
      nextResponse = {
        isError: true,
        response:
          'Uncaught extension error while executing send_text_input_action: Bad state: Unable to fulfill `FlutterDriver.sendTextInputAction`. Text emulation is disabled.',
      };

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

    it('reports a Flutter finder deadline as a WebDriver timeout', async () => {
      const driver = await createConnectedDriver();
      nextResponse = {isError: true, response: 'Timeout while executing waitFor: TimeoutException'};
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

    it('expires both unanswered scroll RPCs while the VM socket stays open', {timeout: 5000}, async () => {
      const driver = await createConnectedDriver();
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
      const server = new Server({host: '127.0.0.1', port: 0});
      await new Promise<void>((resolve) => server.on('listening', resolve));
      const port = tcpPort(server.wss);
      server.register('getVM', () => ({isolates: [{id: 'isolates/1'}]}), '/ws');
      server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');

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
        const server = new Server({host: '127.0.0.1', port: 0});
        await new Promise<void>((resolve) => server.on('listening', resolve));
        const port = tcpPort(server.wss);
        server.register('getVM', () => ({isolates: [{name: 'main', id: 'isolates/1'}]}), '/ws');
        server.register('getIsolate', () => ({extensionRPCs: ['ext.flutter.driver']}), '/ws');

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
