import { EditStatusWatcher, type EditStatusRow, type EditStatusSource } from '../EditStatusWatcher';

function row(partial: Partial<EditStatusRow> & { sessionId: string }): EditStatusRow {
  return { editing: false, file: '', updatedAt: new Date().toISOString(), ...partial };
}

class FakeSource implements EditStatusSource {
  rows: EditStatusRow[] = [];
  queryAll(): Promise<readonly EditStatusRow[]> {
    return Promise.resolve(this.rows);
  }
}

/** ポーリング 1 サイクルの完了を待つ */
async function tick(): Promise<void> {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

/** fake timers 下で浮いた microtask（queryAll の await 連鎖）を排出する */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

describe('EditStatusWatcher', () => {
  let source: FakeSource;
  let watcher: EditStatusWatcher;

  beforeEach(() => {
    source = new FakeSource();
  });

  afterEach(() => {
    watcher?.dispose();
  });

  it('timestamp が進まない frozen editing=true 行も stale 化で false に解除される (RC1 回帰)', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-06-27T00:00:00.000Z'));
      const frozen = new Date().toISOString();
      source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: frozen })];
      const cb = jest.fn();
      watcher = new EditStatusWatcher(source);
      watcher.onStatusChange(cb);
      await flushMicrotasks();
      expect(cb).toHaveBeenLastCalledWith(true, '/ws/a.ts');
      cb.mockClear();

      // 行は一切更新されない（timestamp 据え置き）。時計だけ 31s 進めて stale 化させる。
      jest.setSystemTime(new Date(Date.parse(frozen) + 31_000));
      await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
      await flushMicrotasks();
      expect(cb).toHaveBeenCalledWith(false, '/ws/a.ts');
    } finally {
      jest.useRealTimers();
    }
  });

  it('stale 解除は一度だけ発火し、以降は繰り返さない (RC1)', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-06-27T00:00:00.000Z'));
      const frozen = new Date().toISOString();
      source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: frozen })];
      const cb = jest.fn();
      watcher = new EditStatusWatcher(source);
      watcher.onStatusChange(cb);
      await flushMicrotasks();
      cb.mockClear();

      jest.setSystemTime(new Date(Date.parse(frozen) + 31_000));
      const poll = (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll.bind(watcher);
      await poll();
      await flushMicrotasks();
      await poll();
      await flushMicrotasks();
      const falseCalls = cb.mock.calls.filter(([editing]) => editing === false);
      expect(falseCalls).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('新しい timestamp で editing=false が来れば通常どおり解除する (RC1 非回帰)', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-06-27T00:00:00.000Z'));
      const t0 = new Date().toISOString();
      source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: t0 })];
      const cb = jest.fn();
      watcher = new EditStatusWatcher(source);
      watcher.onStatusChange(cb);
      await flushMicrotasks();
      expect(cb).toHaveBeenLastCalledWith(true, '/ws/a.ts');
      cb.mockClear();

      // 直後（stale 前）に editing=false の新しい行が来る通常フロー。
      jest.setSystemTime(new Date(Date.parse(t0) + 1_000));
      source.rows = [row({ sessionId: 's1', editing: false, file: '/ws/a.ts', updatedAt: new Date().toISOString() })];
      await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
      await flushMicrotasks();
      expect(cb).toHaveBeenLastCalledWith(false, '/ws/a.ts');
    } finally {
      jest.useRealTimers();
    }
  });

  it('編集中に A から B へ移ると A を解除して B をロックする', async () => {
    const t0 = new Date().toISOString();
    source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: t0 })];
    const cb = jest.fn();
    watcher = new EditStatusWatcher(source);
    watcher.onStatusChange(cb);
    await tick();
    cb.mockClear();

    source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/b.ts', updatedAt: new Date(Date.parse(t0) + 1000).toISOString() })];
    await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
    expect(cb.mock.calls).toEqual([[false, '/ws/a.ts'], [true, '/ws/b.ts']]);
  });

  it('editing=false への遷移は直前にロックしたファイルを解除する', async () => {
    const t0 = new Date().toISOString();
    source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: t0 })];
    const cb = jest.fn();
    watcher = new EditStatusWatcher(source);
    watcher.onStatusChange(cb);
    await tick();
    cb.mockClear();

    source.rows = [row({ sessionId: 's1', editing: false, file: '/ws/b.ts', updatedAt: new Date(Date.parse(t0) + 1000).toISOString() })];
    await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
    expect(cb.mock.calls).toEqual([[false, '/ws/a.ts']]);
  });

  it('stale 解除は最新行の file が変わっていても直前のロックを解除する', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-06-27T00:00:00.000Z'));
      const t0 = new Date().toISOString();
      source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: t0 })];
      const cb = jest.fn();
      watcher = new EditStatusWatcher(source);
      watcher.onStatusChange(cb);
      await flushMicrotasks();
      cb.mockClear();

      jest.setSystemTime(new Date(Date.parse(t0) + 31_000));
      source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/b.ts', updatedAt: t0 })];
      await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
      expect(cb.mock.calls).toEqual([[false, '/ws/a.ts']]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('editing=false しか観測できなくても、開始を補ってから終了を通知する', async () => {
    source.rows = [row({ sessionId: 's1', editing: false, file: '/ws/a.ts' })];
    const cb = jest.fn();
    watcher = new EditStatusWatcher(source);
    watcher.onStatusChange(cb);
    await tick();
    expect(cb.mock.calls).toEqual([[true, '/ws/a.ts'], [false, '/ws/a.ts']]);
  });

  it('複数のセッションでは、最後に更新されたものだけを見る', async () => {
    const now = Date.now();
    source.rows = [
      row({ sessionId: 'new', editing: true, file: '/ws/new.ts', updatedAt: new Date(now).toISOString() }),
      row({ sessionId: 'old', editing: true, file: '/ws/old.ts', updatedAt: new Date(now - 1000).toISOString() }),
    ];
    const cb = jest.fn();
    watcher = new EditStatusWatcher(source);
    watcher.onStatusChange(cb);
    await tick();
    expect(cb.mock.calls).toEqual([[true, '/ws/new.ts']]);
  });

  it('問い合わせに失敗したらログへ残し、次のポーリングを続ける', async () => {
    const query = jest.spyOn(source, 'queryAll').mockRejectedValueOnce(new Error('worker down'));
    const logError = jest.fn();
    const cb = jest.fn();
    watcher = new EditStatusWatcher(source, logError);
    watcher.onStatusChange(cb);
    await tick();
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('worker down'));
    expect(cb).not.toHaveBeenCalled();

    source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts' })];
    await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
    expect(query).toHaveBeenCalledTimes(2);
    expect(cb.mock.calls).toEqual([[true, '/ws/a.ts']]);
  });

  // Bash の実行は editing=true を file なしで送る。直前に編集したファイルをロックしていた
  it('Bash の実行（file が空の editing=true）ではロックしない', async () => {
    const t0 = new Date().toISOString();
    source.rows = [row({ sessionId: 's1', editing: false, file: '', updatedAt: t0 })];
    const cb = jest.fn();
    watcher = new EditStatusWatcher(source);
    watcher.onStatusChange(cb);
    await tick();
    cb.mockClear();

    source.rows = [row({ sessionId: 's1', editing: true, file: '', updatedAt: new Date(Date.parse(t0) + 1000).toISOString() })];
    await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
    source.rows = [row({ sessionId: 's1', editing: false, file: '', updatedAt: new Date(Date.parse(t0) + 2000).toISOString() })];
    await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
    expect(cb).not.toHaveBeenCalled();
  });

  it('編集中のファイルは、続く Bash の実行で解除する', async () => {
    const t0 = new Date().toISOString();
    source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.md', updatedAt: t0 })];
    const cb = jest.fn();
    watcher = new EditStatusWatcher(source);
    watcher.onStatusChange(cb);
    await tick();
    cb.mockClear();

    source.rows = [row({ sessionId: 's1', editing: true, file: '', updatedAt: new Date(Date.parse(t0) + 1000).toISOString() })];
    await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
    expect(cb.mock.calls).toEqual([[false, '/ws/a.md']]);
  });
});
