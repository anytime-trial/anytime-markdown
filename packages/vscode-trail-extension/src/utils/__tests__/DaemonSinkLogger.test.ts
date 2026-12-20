import { DaemonSinkLogger } from '../DaemonSinkLogger';

describe('DaemonSinkLogger', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('flushes batched logs after debounce', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const sink = new DaemonSinkLogger({ baseUrl: 'http://localhost:1234', fetcher });
    sink.info('a');
    sink.info('b');
    expect(fetcher).not.toHaveBeenCalled();
    jest.advanceTimersByTime(250);
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetcher.mock.calls[0][1].body as string);
    expect(body.logs).toHaveLength(2);
    expect(body.logs[0].level).toBe('info');
    expect(body.logs[0].component).toBe('TrailLogger');
  });

  it('flushes immediately on error level', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const sink = new DaemonSinkLogger({ baseUrl: 'http://localhost:1234', fetcher });
    sink.error('boom', new Error('x'));
    // microtask flush
    await Promise.resolve();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetcher.mock.calls[0][1].body as string);
    expect(body.logs[0].level).toBe('error');
    expect(body.logs[0].stack).toContain('Error: x');
  });

  it('flushes when buffer reaches batchSize entries', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const sink = new DaemonSinkLogger({ baseUrl: 'http://localhost:1234', fetcher, batchSize: 50 });
    for (let i = 0; i < 50; i++) sink.info(`m${i}`);
    await Promise.resolve();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('drops oldest entries when buffer exceeds ringMax (network down)', () => {
    const fetcher = jest.fn().mockRejectedValue(new Error('offline'));
    const sink = new DaemonSinkLogger({
      baseUrl: 'http://localhost:1234',
      fetcher,
      ringMax: 256,
      retryDelaysMs: [],
    });
    for (let i = 0; i < 300; i++) sink.debug(`m${i}`);
    expect(sink.bufferSize()).toBeLessThanOrEqual(256);
  });

  it('respects minLevel filter', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const sink = new DaemonSinkLogger({ baseUrl: 'http://localhost:1234', fetcher, minLevel: 'warn' });
    sink.debug('d');
    sink.info('i');
    sink.warn('w');
    jest.advanceTimersByTime(250);
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetcher.mock.calls[0][1].body as string);
    expect(body.logs).toHaveLength(1);
    expect(body.logs[0].level).toBe('warn');
  });

  it('child concatenates component with dot separator', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const sink = new DaemonSinkLogger({ baseUrl: 'http://localhost:1234', fetcher, component: 'Root' });
    const child = sink.child('Sub');
    child.info('m');
    jest.advanceTimersByTime(250);
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetcher.mock.calls[0][1].body as string);
    expect(body.logs[0].component).toBe('Root.Sub');
  });

  describe('溜まったログの送信', () => {
    /** logsApi の MAX_BATCH。超えた POST は 400 になる。 */
    const SERVER_MAX_BATCH = 200;
    const messagesOf = (call: unknown[]): string[] =>
      (JSON.parse((call[1] as { body: string }).body) as { logs: { message: string }[] }).logs.map((l) => l.message);
    const server = () =>
      jest.fn(async (_url: string, init: { body: string }) => {
        const { logs } = JSON.parse(init.body) as { logs: unknown[] };
        return logs.length > SERVER_MAX_BATCH ? { ok: false, status: 400 } : { ok: true, status: 204 };
      });

    // 回帰: 停止中に 200 件を超えて溜まると一括送信が 400 になり、戻して再送を繰り返して以後 1 件も保存されなかった。
    it('サーバーの上限を超えて溜まっても、順序どおり全件届く', async () => {
      const fetcher = server();
      const sink = new DaemonSinkLogger({ baseUrl: undefined, fetcher, retryDelaysMs: [] });
      for (let i = 0; i < 256; i++) sink.debug(`m${i}`);

      sink.setBaseUrl('http://localhost:1234');
      for (let i = 0; i < 100; i++) await Promise.resolve();

      expect(sink.bufferSize()).toBe(0);
      expect(fetcher.mock.calls.flatMap(messagesOf)).toEqual(Array.from({ length: 256 }, (_, i) => `m${i}`));
    });

    it('サーバーが内容を拒否した分は再送せずに捨て、後続を送る', async () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      const fetcher = jest
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 400 })
        .mockResolvedValue({ ok: true, status: 204 });
      const sink = new DaemonSinkLogger({ baseUrl: undefined, fetcher, batchSize: 2 });
      for (const m of ['bad', 'bad2', 'good']) sink.info(m);

      sink.setBaseUrl('http://localhost:1234');
      for (let i = 0; i < 100; i++) await Promise.resolve();

      expect(fetcher.mock.calls.map(messagesOf)).toEqual([['bad', 'bad2'], ['good']]);
      expect(sink.bufferSize()).toBe(0);
      expect(consoleError).toHaveBeenCalledTimes(1);
      consoleError.mockRestore();
    });

    it('最後の試行中に接続先が替わったら、残りを新しい接続先へ送る', async () => {
      let sink: DaemonSinkLogger;
      const fetcher = jest.fn(async (url: string) => {
        if (url.startsWith('http://localhost:1/')) {
          sink.setBaseUrl('http://localhost:2');
          return { ok: false, status: 503 };
        }
        return { ok: true, status: 204 };
      });
      sink = new DaemonSinkLogger({ baseUrl: undefined, fetcher, retryDelaysMs: [] });
      sink.info('a');

      sink.setBaseUrl('http://localhost:1');
      for (let i = 0; i < 100; i++) await Promise.resolve();

      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
        'http://localhost:1/api/logs',
        'http://localhost:2/api/logs',
      ]);
      expect(sink.bufferSize()).toBe(0);
    });

    it.each([429, 503])('一時的な失敗（%i）は捨てずに残す', async (status) => {
      const fetcher = jest.fn().mockResolvedValue({ ok: false, status });
      const sink = new DaemonSinkLogger({ baseUrl: undefined, fetcher, batchSize: 2, retryDelaysMs: [] });
      for (const m of ['a', 'b', 'c']) sink.info(m);

      sink.setBaseUrl('http://localhost:1234');
      for (let i = 0; i < 100; i++) await Promise.resolve();

      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(sink.bufferSize()).toBe(3);
    });
  });
});
