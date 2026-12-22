import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMemoryHook } from '../memoryHook';

const THRESHOLD = 240_000;

describe('runMemoryHook', () => {
  let root: string;
  let workspace: string;
  let docs: string;
  let transcript: string;
  let warn: jest.Mock;
  let entrypoint: string | undefined;
  let originalJudgmentLogDir: string | undefined;

  const usageLine = (tokens: number, extra: object = {}): string =>
    JSON.stringify({
      type: 'assistant',
      ...extra,
      message: {
        content: [{ type: 'text', text: `状態 ${tokens}` }],
        usage: { input_tokens: 1, cache_read_input_tokens: tokens - 2, cache_creation_input_tokens: 1 },
      },
    });
  const userLine = JSON.stringify({ type: 'user', message: { content: '記憶層を実装して' } });
  const writeTranscript = (...lines: string[]): void => writeFileSync(transcript, lines.join('\n'));
  const run = (mode: string, extra: object = {}): unknown =>
    runMemoryHook({
      mode,
      flushThreshold: THRESHOLD,
      input: { session_id: 'sess-1', cwd: workspace, transcript_path: transcript, ...extra },
      warn,
      entrypoint,
    });
  const dumpDir = (): string => join(workspace, '.anytime', 'agent', 'precompact');
  const dumpFile = (): string => join(dumpDir(), 'sess-1.md');

  beforeEach(() => {
    originalJudgmentLogDir = process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    delete process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    root = mkdtempSync(join(tmpdir(), 'memory-hook-'));
    workspace = join(root, 'ws');
    docs = join(root, 'docs-repo');
    transcript = join(root, 'session.jsonl');
    mkdirSync(join(workspace, '.anytime', 'agent'), { recursive: true });
    mkdirSync(join(workspace, '.git'));
    mkdirSync(docs);
    writeFileSync(join(workspace, 'CLAUDE.md'), `# x\n\n- docsRoot: ${docs}\n`);
    warn = jest.fn();
    entrypoint = 'cli';
  });
  afterEach(() => {
    if (originalJudgmentLogDir === undefined) delete process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    else process.env.MEMORY_CORE_JUDGMENT_LOG_DIR = originalJudgmentLogDir;
    rmSync(root, { recursive: true, force: true });
  });

  describe('応答終了時', () => {
    test('閾値に達したら、log.md の場所を示して続行させる', () => {
      writeTranscript(userLine, usageLine(THRESHOLD));
      expect(run('stop')).toEqual({
        decision: 'block',
        reason: expect.stringContaining(join(docs, 'records', 'tasks')),
      });
    });

    test.each(['sdk-cli', 'sdk-ts', 'sdk-py'])(
      '非対話の実行（%s）では促さない（最終報告が促しへの返答に置き換わるため）',
      (value) => {
        entrypoint = value;
        writeTranscript(usageLine(THRESHOLD));
        expect(run('stop')).toBeNull();
        expect(existsSync(dumpDir())).toBe(false);
      },
    );

    test('閾値の手前では何もしない', () => {
      writeTranscript(usageLine(THRESHOLD - 1));
      expect(run('stop')).toBeNull();
    });

    test('圧縮 1 回につき 1 度だけ促し、圧縮後は再び促す', () => {
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop')).not.toBeNull();
      expect(run('stop')).toBeNull();
      run('session-start', { source: 'compact' });
      expect(run('stop')).not.toBeNull();
    });

    test('フックに促された応答の終わりでは促さない', () => {
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop', { stop_hook_active: true })).toBeNull();
    });

    test('最後の応答の文脈量を使い、サブエージェントの分は数えない', () => {
      writeTranscript(usageLine(THRESHOLD * 2), usageLine(50_000), usageLine(THRESHOLD * 2, { isSidechain: true }));
      expect(run('stop')).toBeNull();
    });

    test('記録の置き場所を決めていないプロジェクトでは促さない', () => {
      writeFileSync(join(workspace, 'CLAUDE.md'), '# x\n');
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop')).toBeNull();
      mkdirSync(join(workspace, 'docs', 'records', 'tasks'), { recursive: true });
      expect(run('stop')).not.toBeNull();
    });

    test('env の既存フォルダを優先する', () => {
      const selected = join(root, 'chosen');
      mkdirSync(selected);
      process.env.MEMORY_CORE_JUDGMENT_LOG_DIR = selected;
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop')).toEqual({ decision: 'block', reason: expect.stringContaining(selected) });
    });

    test('env のフォルダが無ければ他の候補へ落とさず促さない', () => {
      process.env.MEMORY_CORE_JUDGMENT_LOG_DIR = join(root, 'missing');
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop')).toBeNull();
    });

    test('サブフォルダの CLAUDE.md より git ルートを使う', () => {
      const sub = join(workspace, 'sub');
      mkdirSync(join(sub, 'docs', 'records', 'tasks'), { recursive: true });
      writeFileSync(join(sub, 'CLAUDE.md'), '- docsRoot: docs\n');
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop', { cwd: sub })).toEqual({ decision: 'block', reason: expect.stringContaining(docs) });
    });

    test('docsRoot が存在しなければ docs に落とさず促さない', () => {
      writeFileSync(join(workspace, 'CLAUDE.md'), '- docsRoot: missing\n');
      mkdirSync(join(workspace, 'docs', 'records', 'tasks'), { recursive: true });
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop')).toBeNull();
    });

    test('git の外では促さない', () => {
      const outside = join(root, 'outside');
      mkdirSync(join(outside, 'docs', 'records', 'tasks'), { recursive: true });
      mkdirSync(join(outside, '.anytime', 'agent'), { recursive: true });
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop', { cwd: outside })).toBeNull();
    });

    test('CLAUDE.md が読めなければ警告して docs へ進む', () => {
      rmSync(join(workspace, 'CLAUDE.md'));
      mkdirSync(join(workspace, 'CLAUDE.md'));
      const fallback = join(workspace, 'docs', 'records', 'tasks');
      mkdirSync(fallback, { recursive: true });
      writeTranscript(usageLine(THRESHOLD));
      expect(run('stop')).toEqual({ decision: 'block', reason: expect.stringContaining(fallback) });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('CLAUDE.md'));
    });

    test('閾値 0 は無効', () => {
      writeTranscript(usageLine(THRESHOLD));
      const input = { session_id: 'sess-1', cwd: workspace, transcript_path: transcript };
      expect(runMemoryHook({ mode: 'stop', flushThreshold: 0, input, warn, entrypoint })).toBeNull();
    });
  });

  describe('圧縮の前後', () => {
    test('圧縮直前に要点を残し、秘密情報は伏せる', () => {
      const key = ['sk', 'ant', 'abc123def456ghi789'].join('-');
      const secret = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: key }] } });
      writeTranscript(userLine, secret);
      expect(run('pre-compact')).toBeNull();
      const dump = readFileSync(dumpFile(), 'utf8');
      expect(dump).toContain('記憶層を実装して');
      expect(dump).toContain('sess-1');
      expect(dump).not.toContain(key);
    });

    test('複数行の発言にある環境変数の値も伏せる', () => {
      const content = '目的\nAUTH_SECRET=hunter2hunter2\nで試す';
      writeTranscript(JSON.stringify({ type: 'user', message: { content } }));
      run('pre-compact');
      expect(readFileSync(dumpFile(), 'utf8')).not.toContain('hunter2');
    });

    test('既存の引き継ぎフォルダには書かない（別セッションへ注入されるため）', () => {
      writeTranscript(userLine);
      run('pre-compact');
      expect(existsSync(join(workspace, '.anytime', 'agent', 'handoff'))).toBe(false);
    });

    test('14 日を過ぎた退避ファイルを消す', () => {
      writeTranscript(userLine);
      mkdirSync(dumpDir());
      const old = join(dumpDir(), 'old.md');
      const recent = join(dumpDir(), 'recent.md');
      const daysAgo = (days: number): Date => new Date(Date.now() - days * 86_400_000);
      for (const [path, days] of [[old, 15], [recent, 13]] as const) {
        writeFileSync(path, '');
        utimesSync(path, daysAgo(days), daysAgo(days));
      }
      run('pre-compact');
      expect(readdirSync(dumpDir()).sort()).toEqual(['recent.md', 'sess-1.md']);
    });

    test('圧縮直後に退避ファイルの場所を知らせる', () => {
      writeTranscript(userLine);
      run('pre-compact');
      expect(JSON.stringify(run('session-start', { source: 'compact' }))).toContain('sess-1.md');
    });

    test('退避ファイルが無いことも知らせる', () => {
      expect(JSON.stringify(run('session-start', { source: 'compact' }))).toContain('退避ファイルはありません');
    });

    test('worktree からは、親にある .anytime/agent を使う', () => {
      const worktree = join(workspace, '.worktrees', 'a');
      mkdirSync(worktree, { recursive: true });
      writeTranscript(userLine);
      run('pre-compact', { cwd: worktree });
      expect(existsSync(dumpFile())).toBe(true);
    });

    test('パスとして解釈されるセッション ID では書かない', () => {
      writeTranscript(userLine);
      run('pre-compact', { session_id: '../../evil' });
      expect(existsSync(dumpDir())).toBe(false);
    });
  });

  test('通常のセッション開始では、索引が上限に近いときだけ知らせる', () => {
    expect(run('session-start', { source: 'startup' })).toBeNull();
    mkdirSync(join(root, 'memory'));
    writeFileSync(join(root, 'memory', 'MEMORY.md'), 'a\n'.repeat(190));
    expect(JSON.stringify(run('session-start', { source: 'startup' }))).toContain('190 行');
  });

  test('worktree とサブフォルダでは、本体リポジトリの索引を見る', () => {
    const git = (...args: string[]): void => {
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: workspace });
    };
    git('init', '--quiet');
    git('commit', '--quiet', '--allow-empty', '-m', 'init');
    const worktree = join(root, 'wt');
    git('worktree', 'add', '--quiet', worktree);
    const subfolder = join(workspace, 'sub');
    mkdirSync(subfolder);
    const projects = join(root, 'projects');
    const memory = join(projects, workspace.replaceAll(/[^A-Za-z0-9]/g, '-'), 'memory');
    mkdirSync(memory, { recursive: true });
    writeFileSync(join(memory, 'MEMORY.md'), 'a\n'.repeat(190));
    for (const cwd of [worktree, subfolder]) {
      const transcript_path = join(projects, 'other', 'sess-1.jsonl');
      expect(JSON.stringify(run('session-start', { cwd, transcript_path }))).toContain('190 行');
    }
  });

  test('記憶への秘密情報の書き込みを拒否する', () => {
    const tool_input = {
      file_path: join(docs, 'records', 'tasks', 'CHG-1', 'log.md'),
      content: ['sk', 'ant', 'abc123def456ghi789'].join('-'),
    };
    expect(run('pre-tool', { tool_input })).toMatchObject({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
    });
  });

  test('知らないモードは警告だけで終える', () => {
    expect(run('unknown')).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});
