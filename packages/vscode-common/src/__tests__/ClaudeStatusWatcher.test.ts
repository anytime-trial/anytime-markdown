import { ClaudeStatusWatcher } from '../claude/ClaudeStatusWatcher';
import type { AgentStatusRow, AgentStatusSource } from '../claude/types';
import fs from 'node:fs';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// JSONL エンリッチ（title/tokens）が本番ホームを読まないよう os.homedir を一時ディレクトリへ。
jest.mock('node:os', () => {
  const actual: typeof import('node:os') = jest.requireActual('node:os');
  return { ...actual, homedir: () => process.env.HOME ?? actual.tmpdir() };
});

function row(partial: Partial<AgentStatusRow> & { sessionId: string }): AgentStatusRow {
  return {
    sessionId: partial.sessionId,
    editing: partial.editing ?? false,
    file: partial.file ?? '',
    branch: partial.branch ?? '',
    workspacePath: partial.workspacePath ?? '',
    sessionEdits: partial.sessionEdits ?? [],
    plannedEdits: partial.plannedEdits ?? [],
    committedCount: partial.committedCount ?? 0,
    lastCommit: partial.lastCommit ?? null,
    pid: partial.pid ?? null,
    terminalPid: partial.terminalPid ?? null,
    updatedAt: partial.updatedAt ?? new Date().toISOString(),
  };
}

class FakeSource implements AgentStatusSource {
  rows: AgentStatusRow[] = [];
  deleted: string[] = [];
  queryAll(): Promise<readonly AgentStatusRow[]> {
    return Promise.resolve(this.rows);
  }
  deleteSession(sessionId: string): Promise<boolean> {
    this.deleted.push(sessionId);
    return Promise.resolve(true);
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

describe('ClaudeStatusWatcher', () => {
  let source: FakeSource;
  let watcher: ClaudeStatusWatcher;

  beforeEach(() => {
    source = new FakeSource();
  });

  afterEach(() => {
    watcher?.dispose();
  });

  it('起動直後にワーカーをポーリングし getAllAgents に反映する', async () => {
    const now = new Date().toISOString();
    source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: now })];
    watcher = new ClaudeStatusWatcher(source);
    await tick();

    const agents = watcher.getAllAgents();
    expect(agents.size).toBe(1);
    const a = agents.get('s1');
    expect(a?.editing).toBe(true);
    expect(a?.file).toBe('/ws/a.ts');
  });

  it('committedCount / lastCommit を AgentInfo に載せる', async () => {
    source.rows = [
      row({
        sessionId: 's1',
        committedCount: 3,
        lastCommit: { hash: 'abc1234', timestamp: '2026-05-31T01:00:00.000Z' },
      }),
    ];
    watcher = new ClaudeStatusWatcher(source);
    await tick();

    const a = watcher.getAllAgents().get('s1');
    expect(a?.committedCount).toBe(3);
    expect(a?.lastCommit).toEqual({ hash: 'abc1234', timestamp: '2026-05-31T01:00:00.000Z' });
  });

  it('pid / terminalPid を AgentInfo に載せる（null は undefined に変換）', async () => {
    source.rows = [
      row({ sessionId: 'with-pid', pid: 1234, terminalPid: 1200 }),
      row({ sessionId: 'no-pid' }),
    ];
    watcher = new ClaudeStatusWatcher(source);
    await tick();

    const withPid = watcher.getAllAgents().get('with-pid');
    expect(withPid?.pid).toBe(1234);
    expect(withPid?.terminalPid).toBe(1200);
    const noPid = watcher.getAllAgents().get('no-pid');
    expect(noPid?.pid).toBeUndefined();
    expect(noPid?.terminalPid).toBeUndefined();
  });

  it('getAgents は stale を除外し getAllAgents は含む', async () => {
    const old = new Date(Date.now() - 60_000).toISOString();
    const fresh = new Date().toISOString();
    source.rows = [
      row({ sessionId: 'old', updatedAt: old }),
      row({ sessionId: 'fresh', updatedAt: fresh }),
    ];
    watcher = new ClaudeStatusWatcher(source);
    await tick();

    expect([...watcher.getAllAgents().keys()].sort()).toEqual(['fresh', 'old']);
    expect([...watcher.getAgents().keys()]).toEqual(['fresh']);
  });

  it('onMultiStatusChange は変化時に呼ばれる', async () => {
    const cb = jest.fn();
    source.rows = [row({ sessionId: 's1', updatedAt: new Date().toISOString() })];
    watcher = new ClaudeStatusWatcher(source);
    watcher.onMultiStatusChange(cb);
    await tick();
    expect(cb).toHaveBeenCalled();
  });

  it('timestamp が進まない frozen editing=true 行も stale 化で false に解除される (RC1 回帰)', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-06-27T00:00:00.000Z'));
      const frozen = new Date().toISOString();
      source.rows = [row({ sessionId: 's1', editing: true, file: '/ws/a.ts', updatedAt: frozen })];
      const cb = jest.fn();
      watcher = new ClaudeStatusWatcher(source);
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
      watcher = new ClaudeStatusWatcher(source);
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
      watcher = new ClaudeStatusWatcher(source);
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
    watcher = new ClaudeStatusWatcher(source);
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
    watcher = new ClaudeStatusWatcher(source);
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
      watcher = new ClaudeStatusWatcher(source);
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

  it('deleteSession はソースへ委譲する', async () => {
    watcher = new ClaudeStatusWatcher(source);
    await watcher.deleteSession('gone');
    expect(source.deleted).toContain('gone');
  });

  it('queryAll が reject してもクラッシュせず空マップになる', async () => {
    const throwing: AgentStatusSource = {
      queryAll: () => Promise.reject(new Error('worker down')),
      deleteSession: () => Promise.resolve(false),
    };
    watcher = new ClaudeStatusWatcher(throwing);
    await tick();
    expect(watcher.getAllAgents().size).toBe(0);
  });
});

describe('ClaudeStatusWatcher JSONL enrichment', () => {
  let home: string;
  let previousHome: string | undefined;
  let watcher: ClaudeStatusWatcher;
  let source: FakeSource;
  let file: string;

  const usage = (tokens: number): string => JSON.stringify({ type: 'assistant', message: { model: 'claude', usage: { input_tokens: tokens } } }) + '\n';
  const poll = async (): Promise<void> => {
    await (watcher as unknown as { handlePoll(): Promise<void> }).handlePoll();
  };

  beforeEach(() => {
    previousHome = process.env.HOME;
    home = mkdtempSync(join(tmpdir(), 'watcher-home-'));
    process.env.HOME = home;
    const project = join(home, '.claude', 'projects', 'project');
    mkdirSync(project, { recursive: true });
    file = join(project, 'session.jsonl');
    source = new FakeSource();
    source.rows = [row({ sessionId: 'session' })];
  });

  afterEach(() => {
    watcher?.dispose();
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
    jest.useRealTimers();
  });

  it('usage 行の後に 300KB の行があってもトークン数を読む', async () => {
    writeFileSync(file, usage(54321) + JSON.stringify({ type: 'tool', text: 'x'.repeat(300 * 1024) }) + '\n');
    watcher = new ClaudeStatusWatcher(source);
    await tick();
    expect(watcher.getAllAgents().get('session')?.contextTokens).toBe(54321);
  });

  it('ai-title 行の後に 100KB の行があってもタイトルを読む', async () => {
    writeFileSync(file, JSON.stringify({ type: 'ai-title', aiTitle: '作業タイトル' }) + '\n' + JSON.stringify({ type: 'tool', text: 'x'.repeat(100 * 1024) }) + '\n');
    watcher = new ClaudeStatusWatcher(source);
    await tick();
    expect(watcher.getAllAgents().get('session')?.sessionTitle).toBe('作業タイトル');
  });

  it('後からタイトルが付いたら期限後のポーリングで反映する', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-20T00:00:00Z'));
    writeFileSync(file, usage(1));
    watcher = new ClaudeStatusWatcher(source);
    await flushMicrotasks();
    expect(watcher.getAllAgents().get('session')?.sessionTitle).toBe('');
    appendFileSync(file, JSON.stringify({ type: 'ai-title', aiTitle: '後から追加' }) + '\n');
    jest.setSystemTime(new Date('2026-12-20T00:00:16Z'));
    await poll();
    expect(watcher.getAllAgents().get('session')?.sessionTitle).toBe('後から追加');
  });

  it('最後が synthetic の usage 0 でも直前の値を使う', async () => {
    writeFileSync(file, usage(23456) + JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', usage: { input_tokens: 0 } } }) + '\n');
    watcher = new ClaudeStatusWatcher(source);
    await tick();
    expect(watcher.getAllAgents().get('session')?.contextTokens).toBe(23456);
  });

  it('compact_boundary の後は postTokens を使う', async () => {
    writeFileSync(file, usage(100000) + JSON.stringify({ type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 53463 } }) + '\n');
    watcher = new ClaudeStatusWatcher(source);
    await tick();
    expect(watcher.getAllAgents().get('session')?.contextTokens).toBe(53463);
  });

  it('compact_boundary の後に新しい usage があればその値を使う', async () => {
    writeFileSync(file, usage(100000) + JSON.stringify({ type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 53463 } }) + '\n' + usage(60000));
    watcher = new ClaudeStatusWatcher(source);
    await tick();
    expect(watcher.getAllAgents().get('session')?.contextTokens).toBe(60000);
  });

  it('projects 直下にフォルダ以外があってもエラーを出さない', async () => {
    writeFileSync(join(home, '.claude', 'projects', '.DS_Store'), '');
    writeFileSync(file, usage(1));
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      watcher = new ClaudeStatusWatcher(source);
      await tick();
      expect(watcher.getAllAgents().get('session')?.contextTokens).toBe(1);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it('読み取り範囲に見つからなければ、前回のトークン数とタイトルを保つ', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-20T00:00:00Z'));
    writeFileSync(file, JSON.stringify({ type: 'ai-title', aiTitle: '前回' }) + '\n' + usage(777));
    watcher = new ClaudeStatusWatcher(source);
    await flushMicrotasks();
    appendFileSync(file, JSON.stringify({ type: 'tool', text: 'x'.repeat(5 * 1024 * 1024) }) + '\n');
    jest.setSystemTime(new Date('2026-12-20T00:00:16Z'));
    await poll();
    expect(watcher.getAllAgents().get('session')).toMatchObject({ contextTokens: 777, sessionTitle: '前回' });
  });

  it('読み取りに失敗したら、大きさが同じでも期限後に読み直す', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-20T00:00:00Z'));
    writeFileSync(file, usage(888));
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const open = jest.spyOn(fs, 'openSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    });
    try {
      watcher = new ClaudeStatusWatcher(source);
      await flushMicrotasks();
      expect(watcher.getAllAgents().get('session')?.contextTokens).toBe(0);
      expect(error).toHaveBeenCalledTimes(1);
      jest.setSystemTime(new Date('2026-12-20T00:00:16Z'));
      await poll();
      expect(watcher.getAllAgents().get('session')?.contextTokens).toBe(888);
    } finally {
      open.mockRestore();
      error.mockRestore();
    }
  });
});
