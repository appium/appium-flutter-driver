import type {EventEmitter} from 'node:events';

import {retryInterval} from 'asyncbox';
export interface LogEntry {
  timestamp: number;
  level: string;
  message: string;
}

export const DEFAULT_MAX_RETRY_COUNT = 10;
export const DEFAULT_BACKOFF_TIME_MS = 3000;

export type Filter = (x: LogEntry) => Promise<boolean>;

export class LogMonitor {
  private readonly _logsEmitter: EventEmitter;
  private readonly _filter: Filter;
  private _lastMatch: LogEntry | null;
  private _outputListener: ((logEntry: LogEntry) => any) | null;

  constructor(logsEmitter: EventEmitter, filter: Filter) {
    this._logsEmitter = logsEmitter;
    this._outputListener = null;
    this._filter = filter;
    this._lastMatch = null;
  }

  get started(): boolean {
    return Boolean(this._outputListener);
  }

  get lastMatch(): LogEntry | null {
    return this._lastMatch;
  }

  clearlastMatch() {
    this._lastMatch = null;
  }

  reset(): this {
    this.clearlastMatch();
    return this.stop().start();
  }

  restoreLastMatch(match: LogEntry | null) {
    this._lastMatch ??= match;
  }

  async waitForLastMatchExist(
    maxRetryCount: number = DEFAULT_MAX_RETRY_COUNT,
    retryBackoffTime: number = DEFAULT_BACKOFF_TIME_MS,
  ): Promise<LogEntry | null> {
    return await retryInterval(maxRetryCount, retryBackoffTime, async () => {
      if (this._lastMatch !== null) {
        return this._lastMatch;
      }
      throw new Error(
        `No Dart VM Service URL found in the device log after ${maxRetryCount} attempts ` +
          `at ${retryBackoffTime} ms intervals. Check that the app starts with the Flutter driver extension ` +
          `enabled or increase appium:retryBackoffTime and appium:maxRetryCount.`,
      );
    });
  }

  start(): this {
    if (this.started) {
      return this;
    }

    this._outputListener = this._onOutput.bind(this);
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    this._logsEmitter.on('output', this._outputListener!);
    return this;
  }

  stop(): this {
    if (!this.started) {
      return this;
    }

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    this._logsEmitter.off('output', this._outputListener!);
    this._outputListener = null;
    return this;
  }

  private async _onOutput(logEntry: LogEntry): Promise<void> {
    if (await this._filter(logEntry)) {
      this._lastMatch = logEntry;
    }
  }
}
