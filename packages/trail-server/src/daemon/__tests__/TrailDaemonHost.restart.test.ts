import { EventEmitter } from 'node:events';

jest.mock('node:child_process', () => ({ fork: jest.fn() }));

import { fork } from 'node:child_process';

import { type DaemonLifecycleEvent, TrailDaemonHost } from '../TrailDaemonHost';
import type { HostRequest } from '../trailDaemonProtocol';

class FakeChild extends EventEmitter {
  pid: number | undefined = 1234;
  exitCode: number | null = null;
  signalCode: string | null = null;
  readonly sent: HostRequest[] = [];
  readonly send = jest.fn((m: HostRequest): boolean => {
    this.sent.push(m);
    return true;
  });
  readonly kill = jest.fn((signal?: string): boolean => {
    this.signalCode = signal ?? 'SIGTERM';
    this.emit('exit', null, this.signalCode);
    return true;
  });
  crash(code = 1): void {
    this.exitCode = code;
    this.emit('exit', code, null);
  }
  replyOk(index: number): void {
    this.emit('message', { type: 'response', id: this.sent[index].id, ok: true });
  }
  replyError(index: number, message: string): void {
    this.emit('message', { type: 'response', id: this.sent[index].id, ok: false, error: { message } });
  }
}

const forkMock = fork as jest.MockedFunction<typeof fork>;
let children: FakeChild[];
let events: DaemonLifecycleEvent[];
let host: TrailDaemonHost;

const flush = async (): Promise<void> => { await jest.advanceTimersByTimeAsync(0); };
const kinds = (): string[] => events.map((e) => e.kind);

beforeEach(() => {
  jest.useFakeTimers();
  children = [];
  events = [];
  forkMock.mockReset();
  forkMock.mockImplementation((): never => {
    const child = new FakeChild();
    children.push(child);
    return child as never;
  });
  host = new TrailDaemonHost('/fake/trail-daemon.js', { restartDelaysMs: [10, 20], stableAfterMs: 1000 });
  host.onLifecycle((e) => events.push(e));
  host.start();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('TrailDaemonHost の自動復帰', () => {
  it('意図しない終了を通知し、待機後に再起動する', async () => {
    children[0].crash(7);
    expect(events).toEqual([{ kind: 'crashed', code: 7, signal: null, restartInMs: 10 }]);
    expect(children).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(10);
    expect(children).toHaveLength(2);
    expect(kinds()).toEqual(['crashed', 'restarted']);
  });

  it('再起動後に、初期化呼び出しを最新の引数で順に再送する', async () => {
    // 呼び出し順に関わらず configure → startHttpServer → start → 設定 の順に戻す
    for (const [method, params] of [
      ['configure', { a: 1 }],
      ['start', { intervalMs: 5 }],
      ['startHttpServer', { p: 1 }],
      ['setDocsPath', { docsPath: 'old' }],
      ['setDocsPath', { docsPath: 'new' }],
      ['runOnce', { reason: 'manual' }],
    ] as const) {
      const p = host.call(method, params);
      children[0].replyOk(children[0].sent.length - 1);
      await p;
    }
    children[0].crash();
    await jest.advanceTimersByTimeAsync(10);
    for (let i = 0; i < 4; i++) {
      children[1].replyOk(i);
      await flush();
    }
    expect(children[1].sent.map((m) => [m.method, m.params])).toEqual([
      ['configure', { a: 1 }],
      ['startHttpServer', { p: 1 }],
      ['start', { intervalMs: 5 }],
      ['setDocsPath', { docsPath: 'new' }],
    ]);
    expect(kinds()).toEqual(['crashed', 'restarted']);
  });

  it('stop 済みの定期実行は再開しない', async () => {
    void host.call('start', { intervalMs: 5 });
    void host.call('stop');
    children[0].replyOk(0);
    children[0].replyOk(1);
    children[0].crash();
    await jest.advanceTimersByTimeAsync(10);
    expect(children[1].sent).toEqual([]);
  });

  it('再送の失敗を通知し、残りの再送は続ける', async () => {
    void host.call('configure', {});
    void host.call('startHttpServer', {});
    children[0].replyOk(0);
    children[0].replyOk(1);
    children[0].crash();
    await jest.advanceTimersByTimeAsync(10);
    children[1].replyError(0, 'bad config');
    await flush();
    children[1].replyOk(1);
    await flush();
    expect(events[1]).toMatchObject({ kind: 'replayFailed', method: 'configure', error: 'bad config' });
    expect(children[1].sent.map((m) => m.method)).toEqual(['configure', 'startHttpServer']);
  });

  it('上限まで落ち続けたら再起動をやめて gaveUp を通知する', async () => {
    children[0].crash();
    await jest.advanceTimersByTimeAsync(10);
    children[1].crash();
    await jest.advanceTimersByTimeAsync(20);
    children[2].crash(9);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(children).toHaveLength(3);
    expect(events.at(-1)).toEqual({ kind: 'gaveUp', code: 9, signal: null });
    expect(() => host.call('getStatus')).toThrow(/not running/);
  });

  it('安定稼働した後のクラッシュは回数を数え直す', async () => {
    children[0].crash();
    await jest.advanceTimersByTimeAsync(10);
    await jest.advanceTimersByTimeAsync(1000);
    children[1].crash();
    expect(events.at(-1)).toMatchObject({ kind: 'crashed', restartInMs: 10 });
  });

  it('dispose による終了では通知も再起動もしない', async () => {
    await host.dispose(30);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(children).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it('再起動待ちの間に dispose したら再起動しない', async () => {
    children[0].crash();
    await host.dispose(30);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(children).toHaveLength(1);
  });

  it('fork 自体の失敗 (error のみで exit が来ない) も復帰対象にする', async () => {
    const rejected = expect(host.call('getStatus')).rejects.toThrow(/ENOENT/);
    children[0].pid = undefined;
    children[0].emit('error', new Error('spawn ENOENT'));
    await rejected;
    expect(kinds()).toEqual(['crashed']);
    await jest.advanceTimersByTimeAsync(10);
    expect(children).toHaveLength(2);
  });

  it('クラッシュ時に保留中の呼び出しを reject する', async () => {
    const rejected = expect(host.call('getStatus')).rejects.toThrow(/exited/);
    children[0].crash();
    await rejected;
  });
});
