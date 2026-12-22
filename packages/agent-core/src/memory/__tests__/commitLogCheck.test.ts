import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

import { runMemoryHook } from '../memoryHook';

describe('Stop フックのコミット記録チェック', () => {
  let root: string;
  let workspace: string;
  let recordsDir: string;
  let logFile: string;
  let transcript: string;
  let stateFile: string;
  let now: number;
  let sequence: number;
  let originalRecordsDir: string | undefined;

  function runGit(args: readonly string[], date?: string): string {
    return execFileSync('git', [
      '-c', 'user.name=Tester', '-c', 'user.email=tester@localhost',
      '-c', 'core.hooksPath=/dev/null', '-c', 'core.logAllRefUpdates=true',
      ...args,
    ], {
      cwd: workspace,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_COMMITTER_DATE: date,
        GIT_AUTHOR_DATE: date,
      },
    }).trim();
  }

  const git = (...args: string[]): string => runGit(args);

  function setupCommit(message: string): void {
    runGit(['commit', '--quiet', '--allow-empty', '-m', message], new Date(Date.now() - 60_000).toISOString());
  }

  function toolUse(command: string, id: string, time: number, isSidechain = false): string {
    return JSON.stringify({
      type: 'assistant',
      timestamp: new Date(time).toISOString(),
      isSidechain,
      message: { content: [{ type: 'tool_use', name: 'Bash', id, input: { command } }] },
    });
  }

  function toolResult(id: string, time: number): string {
    return JSON.stringify({
      type: 'user',
      timestamp: new Date(time).toISOString(),
      message: { content: [{ type: 'tool_result', tool_use_id: id }] },
    });
  }

  function bash(args: readonly string[]): string {
    const id = `bash-${++sequence}`;
    const start = Date.now();
    git(...args);
    const end = Date.now();
    appendFileSync(transcript, [
      toolUse(`git ${args.join(' ')}`, id, start),
      toolResult(id, end),
      '',
    ].join('\n'));
    return git('rev-parse', 'HEAD');
  }

  function record(sessionId = 'sess-1'): void {
    now += 1000;
    writeFileSync(logFile, `## 判断ログ\n\n- セッション ID: ${sessionId}\n記録を更新\n`);
    const timestamp = new Date(now);
    utimesSync(logFile, timestamp, timestamp);
  }

  function stop({ flushThreshold = 0, entrypoint = 'cli', active = false } = {}): object | null {
    now = Math.max(Date.now(), now + 1);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      return runMemoryHook({
        mode: 'stop',
        input: { session_id: 'sess-1', cwd: workspace, transcript_path: transcript, stop_hook_active: active },
        flushThreshold,
        entrypoint,
        warn: jest.fn(),
      });
    } finally {
      clock.mockRestore();
    }
  }

  function expectWarning(result: object | null, hash: string, count = 1): void {
    const message = result && 'systemMessage' in result ? result.systemMessage : undefined;
    expect(result).toEqual({ systemMessage: expect.stringMatching(/^\[memory\] /) });
    expect(message).toContain(`${count} 件`);
    expect(message).toContain(hash.slice(0, 7));
    expect(message).toContain(recordsDir);
    expect(message).toMatch(/決めたことがあれば、タスクの log\.md に記録するよう Claude に指示してください。$/);
  }

  beforeEach(() => {
    originalRecordsDir = process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    delete process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    root = mkdtempSync(join(tmpdir(), 'commit-log-check-'));
    workspace = join(root, 'repo');
    const agentHome = join(workspace, '.anytime', 'agent');
    recordsDir = join(workspace, 'docs', 'records', 'tasks');
    logFile = join(recordsDir, 'TASK-1', 'log.md');
    transcript = join(root, 'session.jsonl');
    stateFile = join(agentHome, 'commit-log', 'sess-1.json');
    mkdirSync(agentHome, { recursive: true });
    mkdirSync(join(recordsDir, 'TASK-1'), { recursive: true });
    git('init', '--quiet', '--initial-branch=main');
    setupCommit('init');
    writeFileSync(transcript, JSON.stringify({ type: 'user', message: { content: 'タスクを進めて' } }) + '\n');
    now = Date.now();
    sequence = 0;
  });

  afterEach(() => {
    if (originalRecordsDir === undefined) delete process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    else process.env.MEMORY_CORE_JUDGMENT_LOG_DIR = originalRecordsDir;
    rmSync(root, { recursive: true, force: true });
  });

  test('未記録のコミットを 1 度だけ通知し、記録後の新しいコミットで再び通知する', async () => {
    record();
    expect(stop()).toBeNull();
    bash(['commit', '--quiet', '--allow-empty', '-m', 'first']);
    const second = bash(['commit', '--quiet', '--allow-empty', '-m', 'second']);
    expectWarning(stop(), second, 2);
    expect(stop()).toBeNull();

    record();
    expect(stop()).toBeNull();
    // reflog の秒精度で、記録の前後のコミットが同じ区間に入らないようにする。
    await setTimeout(1000);
    const third = bash(['commit', '--quiet', '--allow-empty', '-m', 'third']);
    expectWarning(stop({ active: true }), third);
  });

  test.each([true, false])('同じ応答の中の記録で警告を出さない（コミットが先=%s）', (commitFirst) => {
    record();
    expect(stop()).toBeNull();
    if (!commitFirst) record();
    bash(['commit', '--quiet', '--allow-empty', '-m', 'recorded']);
    if (commitFirst) record();
    expect(stop()).toBeNull();
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
      offset: readFileSync(transcript).length,
      since: now,
      warned: false,
    });
    expect(stop()).toBeNull();
  });

  test('このセッションの記録が無ければ状態を作らない', () => {
    expect(stop()).toBeNull();
    expect(existsSync(stateFile)).toBe(false);
    record('sess-10');
    expect(stop()).toBeNull();
    expect(existsSync(stateFile)).toBe(false);
  });

  test('セッション ID の後に注記が付いた、実際の書式の記録も見つける', () => {
    writeFileSync(logFile, '## 2026-12-22 13:48 判断ログ\n\nセッション ID: sess-1（時刻は UTC）\n\n- 目的: x\n');
    expect(stop()).toBeNull();
    expect(existsSync(stateFile)).toBe(true);
    const commit = bash(['commit', '--quiet', '--allow-empty', '-m', 'annotated']);
    expectWarning(stop(), commit);
  });

  test('別 worktree で git -C を使ったコミットを数える', () => {
    const worktree = join(root, 'wt');
    git('worktree', 'add', '--quiet', '-b', 'linked', worktree);
    record();
    expect(stop()).toBeNull();
    bash(['-C', worktree, 'commit', '--quiet', '--allow-empty', '-m', 'linked']);
    expectWarning(stop(), git('-C', worktree, 'rev-parse', 'HEAD'));
  });

  test('別リポジトリへのコミットを数えない', () => {
    const other = join(root, 'other');
    git('init', '--quiet', other);
    record();
    expect(stop()).toBeNull();
    bash(['-C', other, 'commit', '--quiet', '--allow-empty', '-m', 'other']);
    expect(stop()).toBeNull();
  });

  test('区間外と git を含まない Bash とサブエージェントの区間にあるコミットを数えない', () => {
    record();
    expect(stop()).toBeNull();
    const start = Date.now();
    git('commit', '--quiet', '--allow-empty', '-m', 'parallel');
    const end = Date.now();
    appendFileSync(transcript, [
      toolUse('git commit', 'old', start - 20_000),
      toolResult('old', start - 10_000),
      toolUse('echo commit', 'echo', start),
      toolResult('echo', end),
      toolUse('git commit', 'sidechain', start, true),
      toolResult('sidechain', end),
      '',
    ].join('\n'));
    expect(stop()).toBeNull();
  });

  test('ブランチ切替と早送り merge を数えず、--no-ff の merge は 1 件数える', () => {
    git('switch', '--quiet', '-c', 'topic');
    setupCommit('topic');
    record();
    expect(stop()).toBeNull();
    const start = Date.now();
    git('switch', '--quiet', 'main');
    git('merge', '--quiet', '--ff-only', 'topic');
    appendFileSync(transcript, [
      toolUse('git switch main && git merge --ff-only topic', 'fast-forward', start),
      toolResult('fast-forward', Date.now()),
      '',
    ].join('\n'));
    expect(stop()).toBeNull();

    git('switch', '--quiet', 'topic');
    setupCommit('more');
    git('switch', '--quiet', 'main');
    const startMerge = Date.now();
    git('merge', '--quiet', '--no-ff', 'topic');
    appendFileSync(transcript, [
      toolUse('git merge --no-ff topic', 'merge', startMerge),
      toolResult('merge', Date.now()),
      '',
    ].join('\n'));
    expectWarning(stop(), git('rev-parse', 'HEAD'));
  });

  test('改行で終わらない最後の行は次の Stop で読む', () => {
    record();
    expect(stop()).toBeNull();
    appendFileSync(transcript, JSON.stringify({ type: 'user', message: { content: '日本語' } }) + '\n');
    const start = Date.now();
    git('commit', '--quiet', '--allow-empty', '-m', 'partial');
    const line = toolUse('git commit', 'partial', start);
    appendFileSync(transcript, line.slice(0, -1));
    expect(stop()).toBeNull();
    appendFileSync(transcript, `${line.slice(-1)}\n${toolResult('partial', Date.now())}\n`);
    expectWarning(stop(), git('rev-parse', 'HEAD'));
  });

  test('会話ログが短くなったら先頭から読み、Bash の結果が無ければ Stop までを照合する', () => {
    appendFileSync(transcript, readFileSync(transcript, 'utf8').repeat(10));
    record();
    expect(stop()).toBeNull();
    const start = Date.now();
    git('commit', '--quiet', '--allow-empty', '-m', 'no result');
    writeFileSync(transcript, toolUse('git commit', 'no-result', start) + '\n');
    expectWarning(stop(), git('rev-parse', 'HEAD'));
  });

  test('状態を書くときに 14 日を過ぎたファイルを削除する', () => {
    record();
    mkdirSync(dirname(stateFile), { recursive: true });
    const previous = join(dirname(stateFile), 'previous.json');
    writeFileSync(previous, '{}');
    const expired = new Date(now - 15 * 86_400_000);
    utimesSync(previous, expired, expired);

    expect(stop()).toBeNull();
    expect(existsSync(stateFile)).toBe(true);
    expect(existsSync(previous)).toBe(false);
  });

  test.each(['{', '{"offset":"0","since":0,"warned":false}'])('壊れた状態 %s を初期化する', (broken) => {
    record();
    expect(stop()).toBeNull();
    writeFileSync(stateFile, broken);
    expect(stop()).toBeNull();
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
      offset: readFileSync(transcript).length,
      since: now,
      warned: false,
    });
    const commit = bash(['commit', '--quiet', '--allow-empty', '-m', 'after reset']);
    expectWarning(stop(), commit);
  });

  test('非対話では状態を作らず、作成済みの状態にも触れない', () => {
    record();
    expect(stop({ entrypoint: 'sdk-cli' })).toBeNull();
    expect(existsSync(stateFile)).toBe(false);
    expect(stop()).toBeNull();
    const state = readFileSync(stateFile, 'utf8');
    const commit = bash(['commit', '--quiet', '--allow-empty', '-m', 'pending']);
    expect(stop({ entrypoint: 'sdk-cli' })).toBeNull();
    expect(readFileSync(stateFile, 'utf8')).toBe(state);
    expectWarning(stop(), commit);
  });

  test('既存の圧縮の促しを優先し、状態に触れない', () => {
    record();
    expect(stop()).toBeNull();
    const state = readFileSync(stateFile, 'utf8');
    const commit = bash(['commit', '--quiet', '--allow-empty', '-m', 'pending']);
    appendFileSync(transcript, JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 100 } } }) + '\n');
    expect(stop({ flushThreshold: 100 })).toEqual({
      decision: 'block',
      reason: expect.stringContaining(recordsDir),
    });
    expect(readFileSync(stateFile, 'utf8')).toBe(state);
    expectWarning(stop({ flushThreshold: 100, active: true }), commit);
  });
});
