import assert from 'node:assert/strict';
import {after, before, beforeEach, it} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {errors} from 'appium/driver.js';
import {Server} from 'rpc-websockets';

import {execute, TEXT_INPUT_ACTIONS} from '../build/lib/commands/execute.js';
import type {IsolateSocket} from '../build/lib/sessions/isolate_socket.js';
import {connectSocket, executeElementCommand} from '../build/lib/sessions/observatory.js';
import {tcpPort} from './server.js';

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

it('sends send_text_input_action with the exact payload for every valid TextInputAction', {timeout: 5000}, async () => {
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
});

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
