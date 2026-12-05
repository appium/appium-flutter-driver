import assert from 'node:assert/strict';
import {it} from 'node:test';

import type {LogEntry} from '../build/lib/sessions/log-monitor.js';
import {extractObservatoryUrl} from '../build/lib/sessions/observatory.js';

const entry = (message: string): LogEntry => ({
  timestamp: Date.now(),
  level: 'I',
  message,
});

it('extracts legacy Observatory listening URLs', () => {
  const url = extractObservatoryUrl(entry('Observatory listening on http://127.0.0.1:52817/_w_SwaKs9-g=/'));
  assert.equal(url?.href, 'ws://127.0.0.1:52817/_w_SwaKs9-g=/ws');
});

it('extracts legacy Observatory debugger and profiler URLs', () => {
  const url = extractObservatoryUrl(
    entry('An Observatory debugger and profiler on iPhone 15 is available at: http://127.0.0.1:52817/_w_SwaKs9-g=/'),
  );
  assert.equal(url?.href, 'ws://127.0.0.1:52817/_w_SwaKs9-g=/ws');
});

it('extracts Dart VM service listening URLs', () => {
  const url = extractObservatoryUrl(
    entry('12-01 22:35:16.346 1234 9000 I flutter : The Dart VM service is listening on http://127.0.0.1:41234/abc=/'),
  );
  assert.equal(url?.href, 'ws://127.0.0.1:41234/abc=/ws');
});

it('extracts Flutter 3+ Dart VM Service available-at URLs', () => {
  const url = extractObservatoryUrl(
    entry('A Dart VM Service on My iPad is available at: http://127.0.0.1:65015/Aaj81SrdP9Y=/'),
  );
  assert.equal(url?.href, 'ws://127.0.0.1:65015/Aaj81SrdP9Y=/ws');
});

it('inserts a slash before ws when the auth-code URL omits a trailing slash', () => {
  const url = extractObservatoryUrl(
    entry('A Dart VM Service on Pixel 8 is available at: http://127.0.0.1:65015/Aaj81SrdP9Y='),
  );
  assert.equal(url?.href, 'ws://127.0.0.1:65015/Aaj81SrdP9Y=/ws');
});

it('extracts IPv6 Dart VM service URLs', () => {
  const url = extractObservatoryUrl(entry('The Dart VM service is listening on http://[::1]:65015/Aaj81SrdP9Y=/'));
  assert.equal(url?.href, 'ws://[::1]:65015/Aaj81SrdP9Y=/ws');
});

it('ignores Flutter DevTools URLs', () => {
  const url = extractObservatoryUrl(
    entry(
      'The Flutter DevTools debugger and profiler on My iPad is available at: http://127.0.0.1:9102?uri=http://127.0.0.1:65015/Aaj81SrdP9Y=/',
    ),
  );
  assert.equal(url, null);
});
