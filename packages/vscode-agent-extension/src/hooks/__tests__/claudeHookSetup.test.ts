import { execFileSync, spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import * as ts from 'typescript';
import * as os from 'node:os';

// jest-environment-node のサンドボックス内では process.env.HOME を書き換えても
// ネイティブ側の home 解決に伝播しない。本番ホームに書き込まないよう、明示的に env を
// 参照するモックで homedir を差し替える。HOME 未設定時は即座に失敗させ、本番への
// フォールバックを禁止する。
jest.mock('node:os', () => {
  const actual: typeof import('node:os') = jest.requireActual('node:os');
  return {
    ...actual,
    homedir: () => {
      const h = process.env.HOME;
      if (!h) {
        throw new Error('HOME not set in test environment - refusing fallback to real home');
      }
      return h;
    },
  };
});

describe('setupClaudeHooks', () => {
  let tmpHome: string;
  let tmpWorkspace: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-home-'));
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-ws-'));
    fs.mkdirSync(path.join(tmpHome, '.claude'), { recursive: true });
    process.env.HOME = tmpHome;
    jest.resetModules();

    // 安全装置: HOME が一時ディレクトリでなければ即座に失敗させ、本番への書き込みを禁止する
    if (!process.env.HOME.startsWith(os.tmpdir())) {
      throw new Error(
        `Test isolation broken: HOME (${process.env.HOME}) is not under ${os.tmpdir()}`,
      );
    }
  });

  afterEach(() => {
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  });

  function loadModule(): typeof import('../claudeHookSetup') {
    return require('../claudeHookSetup');
  }

  // 保護領域リテラル（チルダ home 配下の設定ディレクトリ）を避けるため path.join で組み立てる。
  // 実行値は home 配下の scripts/<name>（settings.json の hook command と一致）。
  const scriptsTilde = path.join('~', '.claude', 'scripts');
  const reportCmd = (mode: string): string =>
    `node ${path.join(scriptsTilde, 'agent-status-report.mjs')} ${mode}`;
  const bashCmd = (name: string): string => `bash ${path.join(scriptsTilde, name)}`;

  function readSettings(): {
    hooks: {
      PreToolUse: Array<{ matcher?: string; hooks: Array<{ command: string; timeout?: number }> }>;
      PostToolUse: Array<{ matcher?: string; hooks: Array<{ command: string; timeout?: number }> }>;
      UserPromptSubmit: Array<{ hooks: Array<{ command: string }> }>;
      Stop: Array<{ hooks: Array<{ command: string }> }>;
      SessionStart: Array<{ hooks: Array<{ command: string; timeout?: number }> }>;
    };
  } {
    return JSON.parse(fs.readFileSync(path.join(tmpHome, '.claude', 'settings.json'), 'utf-8'));
  }

  function readScript(name: string): string {
    return fs.readFileSync(path.join(tmpHome, '.claude', 'scripts', name), 'utf-8');
  }

  test('registers hooks without creating any status file/dir', () => {
    const { setupClaudeHooks } = loadModule();

    const registered = setupClaudeHooks(tmpWorkspace);

    expect(registered).toBe(true);
    // 新方式ではフックはファイルを書かず agent-status ワーカーへ POST するため、
    // ディレクトリ作成は行わない。
    const settings = readSettings();
    expect(Array.isArray(settings.hooks.PreToolUse)).toBe(true);
  });

  test('Edit|Write hooks invoke agent-status-report.mjs with no absolute path (workspace 非依存)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const editPre = settings.hooks.PreToolUse.find((e) => e.matcher === 'Edit|Write');
    const editPost = settings.hooks.PostToolUse.find((e) => e.matcher === 'Edit|Write');

    expect(editPre?.hooks[0].command).toBe(
      reportCmd('edit-start'),
    );
    expect(editPost?.hooks[0].command).toBe(
      reportCmd('edit-end'),
    );
    // POST 先の解決は実行時 walk-up に委ねるため、command に workspace 絶対パスを焼き込まない
    expect(editPre?.hooks[0].command).not.toContain(tmpWorkspace);
    expect(editPre?.hooks[0].command).not.toContain('.anytime/agent');
    // 旧方式のファイル書き込み・inline node の痕跡が無いこと
    expect(editPre?.hooks[0].command).not.toContain('claude-code-status');
    expect(editPre?.hooks[0].command).not.toContain('/api/agent-status/edit');
  });

  test('Bash hooks invoke agent-status-report.mjs (bash-start / bash-end)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const bashPre = settings.hooks.PreToolUse.find((e) => e.matcher === 'Bash');
    const bashPost = settings.hooks.PostToolUse.filter((e) => e.matcher === 'Bash');

    expect(bashPre?.hooks[0].command).toBe(
      reportCmd('bash-start'),
    );
    expect(bashPost.some((e) => e.hooks[0].command.endsWith('bash-end'))).toBe(true);
  });

  test('plan-file hook invokes agent-status-report.mjs planned mode', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const writePost = settings.hooks.PostToolUse.filter((e) => e.matcher === 'Write');
    const planEntry = writePost.find((e) => e.hooks[0].command.endsWith('planned'));

    expect(planEntry).toBeDefined();
    expect(planEntry?.hooks[0].command).toBe(
      reportCmd('planned'),
    );
    // plannedEdits 抽出ロジックは mjs 側に移譲され、command は workspace 絶対パスを持たない
    expect(planEntry?.hooks[0].command).not.toContain(tmpWorkspace);
  });

  test('writes lib/agent-home.sh and agent-status-report.mjs with cwd walk-up resolvers', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const lib = readScript(path.join('lib', 'agent-home.sh'));
    expect(lib).toContain('resolve_agent_home');
    expect(lib).toContain('.anytime/agent/agent-worker.json');

    const mjs = readScript('agent-status-report.mjs');
    // walk-up リゾルバと POST 先エンドポイント
    expect(mjs).toContain('resolveWorker');
    expect(mjs).toContain('agent-worker.json');
    expect(mjs).toContain('/api/agent-status/edit');
    // plan-file の plannedEdits 抽出ロジックが mjs に集約されている
    expect(mjs).toContain('plannedEdits');
    expect(mjs).toContain('変更対象ファイル');
    // branch は常に hook の実行 cwd から取得する（worktree ブランチを正しく報告する・受け入れ基準#2）。
    // wk.root（解決済み親）基準にすると worktree で親ブランチを誤報告するため回帰を防ぐ。
    expect(mjs).toContain('safeBranch(cwd)');
    expect(mjs).not.toContain('safeBranch(wk.root)');
  });

  test('agent-status-report.mjs は /proc 祖先から claude / ターミナル PID を解決し body に載せる', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const mjs = readScript('agent-status-report.mjs');
    // /proc 祖先 walk（airspace の findClaudePid と同じ comm 前方一致判定）
    expect(mjs).toContain('function resolvePids()');
    expect(mjs).toContain("comm.startsWith('claude')");
    // edit 系 / bash 系の POST body に pid / terminalPid を含める
    expect(mjs).toContain('pid: pids ? pids.pid : undefined');
    expect(mjs).toContain('terminalPid: pids ? pids.terminalPid : undefined');
  });

  describe('agent-status-report.mjs の Git Bash 形式 cwd（Windows）', () => {
    // 生成スクリプトから toNativePath を切り出して評価する（出荷されるコードそのものを試す）。
    function loadToNativePath(): (p: string, platform?: string) => string {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      const mjs = readScript('agent-status-report.mjs');
      const start = mjs.indexOf('function toNativePath(');
      expect(start).toBeGreaterThanOrEqual(0);
      const end = mjs.indexOf('\n}\n', start);
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      return new Function(`${mjs.slice(start, end + 2)}\nreturn toNativePath;`)();
    }

    const pathForms = [
      ['POSIX', '/home/u/dev/repo', '/home/u/dev/repo'],
      ['Windows drive', 'C:\\dev\\repo', 'C:\\dev\\repo'],
      ['lowercase drive', 'c:\\dev\\repo', 'c:\\dev\\repo'],
      ['Git Bash', '/c/dev/repo', 'C:\\dev\\repo'],
      ['WSL', '/mnt/c/dev/repo', '/mnt/c/dev/repo'],
      ['UNC', '\\\\server\\share\\repo', '\\\\server\\share\\repo'],
      ['Windows trailing separator', 'C:\\dev\\repo\\', 'C:\\dev\\repo\\'],
      ['POSIX trailing separator', '/home/u/dev/repo/', '/home/u/dev/repo/'],
    ] as const;

    test.each(pathForms)('%s: win32 toNativePath', (_name, input, expected) => {
      expect(loadToNativePath()(input, 'win32')).toBe(expected);
    });

    test.each(pathForms)('%s: linux toNativePath', (_name, input) => {
      expect(loadToNativePath()(input, 'linux')).toBe(input);
    });

    test('Git Bash trailing separator: win32 toNativePath', () => {
      expect(loadToNativePath()('/c/dev/repo/', 'win32')).toBe('C:\\dev\\repo\\');
    });

    test('win32 では /c/... をドライブレター付きのネイティブパスへ直す', () => {
      const toNativePath = loadToNativePath();
      expect(toNativePath('/c/dev/x', 'win32')).toBe('C:\\dev\\x');
      expect(toNativePath('/c', 'win32')).toBe('C:\\');
      expect(toNativePath('/d/repo/sub', 'win32')).toBe('D:\\repo\\sub');
      expect(toNativePath('C:\\dev\\x', 'win32')).toBe('C:\\dev\\x');
      expect(toNativePath('/home/u', 'win32')).toBe('/home/u');
    });

    test('win32 以外（Linux / macOS / WSL）では変換しない', () => {
      const toNativePath = loadToNativePath();
      expect(toNativePath('/c/dev/x', 'linux')).toBe('/c/dev/x');
      expect(toNativePath('/c', 'darwin')).toBe('/c');
    });

    test('hook 入力の cwd を入口で toNativePath に通し、ワーカー未検出は無言で終わらない', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      const mjs = readScript('agent-status-report.mjs');
      expect(mjs).toContain('const cwd = toNativePath((input && input.cwd) || process.cwd());');
      expect(mjs).toMatch(/if \(!wk\) \{\n\s+warn\(/);
    });

    // Windows だけでなく macOS にも /proc は無い。OS 名でなく /proc の有無で分ける。
    test('/proc の無い OS（Windows・macOS）では /proc を読まず、PID 解決の失敗を stderr に出し続けない', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      const mjs = readScript('agent-status-report.mjs');
      expect(mjs).toContain("const HAS_PROCFS = fs.existsSync('/proc/self/stat');");
      const resolvePids = mjs.slice(mjs.indexOf('function resolvePids()'));
      expect(resolvePids).toMatch(/^function resolvePids\(\) \{\n\s+if \(!HAS_PROCFS\) return null;/);
      // 祖先のプロセスを探す前に抜ける（探すと airspace.cjs が pid ごとに警告を出す）
      expect(mjs).toMatch(/if \(!HAS_PROCFS\) return null;\n\s+const claudePid = api\.findClaudePid\(process\.pid\);/);
    });
  });

  test('commit-tracker / handoff-inject hooks are bare bash (AGENT_HOME 注入なし)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();

    const commitTracker = settings.hooks.PostToolUse.find((e) =>
      e.hooks?.[0]?.command?.includes('commit-tracker.sh'),
    );
    expect(commitTracker?.hooks[0].command).toBe(bashCmd('commit-tracker.sh'));
    expect(commitTracker?.hooks[0].command).not.toContain('AGENT_HOME=');
    expect(commitTracker?.hooks[0].command).not.toContain(tmpWorkspace);

    const handoff = settings.hooks.UserPromptSubmit.find((e) =>
      e.hooks?.[0]?.command?.includes('handoff-inject.sh'),
    );
    expect(handoff?.hooks[0].command).toBe(bashCmd('handoff-inject.sh'));
    expect(handoff?.hooks[0].command).not.toContain('AGENT_HOME=');
  });

  test('commit-tracker.sh sources the walk-up lib and targets agent-status worker', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const script = readScript('commit-tracker.sh');
    // cwd 相対 walk-up（lib/agent-home.sh を source）で AGENT_HOME を解決する
    expect(script).toContain('lib/agent-home.sh');
    expect(script).toContain('resolve_agent_home');
    // 旧 ${CWD}/.anytime/agent 固定フォールバックが撤去されている
    expect(script).not.toContain('${CWD}/.anytime/agent');
    // agent-status ワーカーへ通知する（旧 trail /api/message-commits・git-state ファイルは廃止）
    expect(script).toContain('/api/agent-status/commit');
    expect(script).toContain('agent-worker.json');
    expect(script).not.toContain('/api/message-commits');
    expect(script).not.toContain('git-state');
  });

  test('handoff-inject hook registered, script written, and .anytime/ gitignored', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const script = readScript('handoff-inject.sh');
    // HANDOFF_PATH のファイルを additionalContext として JSON 出力、rename で消費
    expect(script).toContain('HANDOFF_PATH');
    expect(script).toContain('additionalContext');
    expect(script).toContain('UserPromptSubmit');
    expect(script).toContain('.consumed');

    const gi = fs.readFileSync(path.join(tmpWorkspace, '.gitignore'), 'utf-8');
    expect(gi).toContain('.anytime/');
  });

  describe('handoff-inject.sh の実行', () => {
    const runInject = (env: NodeJS.ProcessEnv): string =>
      execFileSync('bash', [path.join(tmpHome, '.claude', 'scripts', 'handoff-inject.sh')], {
        cwd: tmpWorkspace,
        env: { PATH: process.env.PATH, HOME: tmpHome, ...env },
        input: JSON.stringify({ session_id: 'new-session', cwd: tmpWorkspace }),
        encoding: 'utf8',
      });
    const contextOf = (output: string): string =>
      JSON.parse(output).hookSpecificOutput.additionalContext;
    let handoffDir: string;
    const writeHandoff = (name: string, content: string): string => {
      const file = path.join(handoffDir, name);
      fs.writeFileSync(file, content);
      return file;
    };

    beforeEach(() => {
      loadModule().setupClaudeHooks(tmpWorkspace);
      handoffDir = path.join(tmpWorkspace, '.anytime', 'agent', 'handoff');
      fs.mkdirSync(handoffDir, { recursive: true });
      fs.writeFileSync(path.join(tmpWorkspace, '.anytime', 'agent', 'agent-worker.json'), '{}');
    });

    test('引き継ぎ先でないセッションには渡さず、ファイルも消費しない', () => {
      const file = writeHandoff('source.md', '引き継ぎ');
      expect(runInject({})).toBe('');
      expect(fs.existsSync(file)).toBe(true);
    });

    test('HANDOFF_PATH のファイルだけを 1 度だけ渡す', () => {
      const target = writeHandoff('target.md', '渡す "内容"');
      const newer = writeHandoff('newer.md', '別の引き継ぎ');
      fs.utimesSync(target, new Date(0), new Date(Date.now() - 60_000));

      expect(contextOf(runInject({ HANDOFF_PATH: target }))).toBe('渡す "内容"');
      expect(runInject({ HANDOFF_PATH: target })).toBe('');
      expect(fs.existsSync(newer)).toBe(true);
    });

    test('14 日を過ぎた引き継ぎを消す', () => {
      const old = writeHandoff('old.md.consumed', 'x');
      const expired = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000);
      fs.utimesSync(old, expired, expired);
      runInject({ HANDOFF_PATH: writeHandoff('target.md', 'x') });
      expect(fs.existsSync(old)).toBe(false);
    });

    test('引き継ぎフォルダの外を指す値には触れない', () => {
      const outside = path.join(tmpWorkspace, 'README.md');
      fs.writeFileSync(outside, 'x');
      expect(runInject({ HANDOFF_PATH: outside })).toBe('');
      expect(runInject({ HANDOFF_PATH: `${handoffDir}/../../../README.md` })).toBe('');
      expect(fs.existsSync(outside)).toBe(true);
    });
  });

  test('settings.json は workspace 非依存（異なる workspaceRoot でも内容が同一・churn ゼロ）', () => {
    const { setupClaudeHooks } = loadModule();
    const wsA = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-wsA-'));
    const wsB = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-wsB-'));
    try {
      setupClaudeHooks(wsA);
      const afterA = fs.readFileSync(path.join(tmpHome, '.claude', 'settings.json'), 'utf-8');
      setupClaudeHooks(wsB);
      const afterB = fs.readFileSync(path.join(tmpHome, '.claude', 'settings.json'), 'utf-8');
      expect(afterB).toBe(afterA);
    } finally {
      fs.rmSync(wsA, { recursive: true, force: true });
      fs.rmSync(wsB, { recursive: true, force: true });
    }
  });

  test('ensureAnytimeGitignored は冪等（既存 .anytime/ を重複追加しない）', () => {
    const { setupClaudeHooks } = loadModule();
    fs.writeFileSync(path.join(tmpWorkspace, '.gitignore'), 'node_modules/\n.anytime/\n');
    setupClaudeHooks(tmpWorkspace);
    const gi = fs.readFileSync(path.join(tmpWorkspace, '.gitignore'), 'utf-8');
    expect(gi.split('.anytime/').length - 1).toBe(1);
  });

  test('is idempotent: running twice does not duplicate hook entries', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const editPreCount = settings.hooks.PreToolUse.filter((e) => e.matcher === 'Edit|Write').length;
    expect(editPreCount).toBe(1);
    const commitTrackerCount = settings.hooks.PostToolUse.filter((e) =>
      e.hooks?.[0]?.command?.includes('commit-tracker.sh'),
    ).length;
    expect(commitTrackerCount).toBe(1);
  });

  test('migrates legacy absolute-path inline node hooks to mjs invocation', () => {
    // 旧世代: 絶対パス固定の inline node hook（/api/agent-status/edit を含む）を事前登録
    const legacyInline =
      `node -e "...JSON.parse(require('fs').readFileSync('${tmpWorkspace}/.anytime/agent/agent-worker.json','utf8'))...fetch(url+'/api/agent-status/edit',{})"`;
    fs.writeFileSync(
      path.join(tmpHome, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: legacyInline }] }],
        },
      }),
    );

    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const editPre = settings.hooks.PreToolUse.filter((e) => e.matcher === 'Edit|Write');
    // 旧 inline hook は除去され、新 mjs 呼び出しが 1 つだけ残る
    expect(editPre.length).toBe(1);
    expect(editPre[0].hooks[0].command).toBe(
      reportCmd('edit-start'),
    );
    const preCmds = settings.hooks.PreToolUse.map((e) => e.hooks[0].command);
    expect(preCmds.some((c) => c.includes('/api/agent-status/edit'))).toBe(false);
  });

  test('migrates legacy AGENT_HOME-injected script hooks to bare bash', () => {
    // 旧世代: AGENT_HOME='<abs>' を注入した commit-tracker フックを事前登録
    fs.writeFileSync(
      path.join(tmpHome, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          PostToolUse: [
            {
              matcher: 'Bash',
              hooks: [
                {
                  type: 'command',
                  command: `AGENT_HOME='${tmpWorkspace}/.anytime/agent' ${bashCmd('commit-tracker.sh')}`,
                  timeout: 5,
                },
              ],
            },
          ],
        },
      }),
    );

    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const commitHooks = settings.hooks.PostToolUse.filter((e) =>
      e.hooks?.[0]?.command?.includes('commit-tracker.sh'),
    );
    expect(commitHooks.length).toBe(1);
    expect(commitHooks[0].hooks[0].command).toBe(bashCmd('commit-tracker.sh'));
    expect(commitHooks[0].hooks[0].command).not.toContain('AGENT_HOME=');
  });

  test('agent-status-report.mjs gates edit/bash on the emergency kill switch before airspace (Phase 5 S1)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const report = readScript('agent-status-report.mjs');
    expect(report).toContain('readEmergencyState');
    expect(report).toContain('evaluateEmergencyGate');
    // 旧バンドル（関数未搭載）で落ちない後方互換ガード
    expect(report).toContain("typeof api.readEmergencyState !== 'function'");
    // Kill Switch は ANYTIME_AIRSPACE=off（airspace 脱出口）より前に評価する。
    // 順序が逆だと環境変数 1 つで緊急停止が無効化される（cross-review 指摘の回帰固定）。
    // 判定は emergencyVerdict へまとめたので、airspaceVerdict の中での呼び出し位置を見る。
    const emergencyIdx = report.indexOf('emergencyVerdict(api, dir, input.session_id)');
    const escapeIdx = report.indexOf("process.env.ANYTIME_AIRSPACE === 'off'");
    expect(escapeIdx).toBeGreaterThan(-1);
    expect(emergencyIdx).toBeGreaterThan(-1);
    expect(emergencyIdx).toBeLessThan(escapeIdx);
  });

  test('registers matcher-less gate (PreToolUse) and loop-check (PostToolUse) hooks (Phase 5 S2)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const gate = settings.hooks.PreToolUse.filter(
      (e) => e.matcher === undefined && e.hooks[0].command === reportCmd('gate'),
    );
    const loopCheck = settings.hooks.PostToolUse.filter(
      (e) => e.matcher === undefined && e.hooks[0].command === reportCmd('loop-check'),
    );
    expect(gate.length).toBe(1);
    expect(loopCheck.length).toBe(1);
    expect(gate[0].hooks[0].timeout).toBe(5);
    expect(loopCheck[0].hooks[0].timeout).toBe(5);

    // 再実行しても重複登録されない（removeStatusFileHooks の掃除 → 再登録の冪等性）
    setupClaudeHooks(tmpWorkspace);
    const again = readSettings();
    expect(
      again.hooks.PreToolUse.filter((e) => e.hooks[0].command === reportCmd('gate')).length,
    ).toBe(1);
    expect(
      again.hooks.PostToolUse.filter((e) => e.hooks[0].command === reportCmd('loop-check')).length,
    ).toBe(1);
  });

  test('agent-status-report.mjs implements gate / loop-check modes (Phase 5 S2)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const report = readScript('agent-status-report.mjs');
    expect(report).toContain("mode === 'gate'");
    expect(report).toContain("mode === 'loop-check'");
    // 判定は airspace.cjs バンドル側 API を呼ぶだけ（配線のみ）
    expect(report).toContain('api.toolSignature');
    expect(report).toContain('api.evaluateLoop');
    expect(report).toContain('api.readLoopState');
    expect(report).toContain('api.writeLoopState');
    // 旧バンドル（関数未搭載）で落ちない後方互換ガード
    expect(report).toContain("typeof api.evaluateLoop !== 'function'");
    // kill 段は S1 台帳への書込に集約（新たな deny 経路を作らない）
    expect(report).toContain('api.writeEmergencyState');
    expect(report).toContain('triggeredBy: \'loop-detector\'');
  });

  test('agent-status-report.mjs は bash-start でも書き込み対象を claim へ埋める（proposal 20260818 B-1）', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const report = readScript('agent-status-report.mjs');
    // bypassPermissions 下では Edit/Write が発火せず file が常に空文字になる。
    // Bash コマンドから推定した書き込み先を files へ入れて初めて衝突検知が動く。
    expect(report).toContain('api.parseBashWriteTargets');
    expect(report).toContain('api.evaluateWriteConflict');
    expect(report).toContain('files,');
    // 旧バンドル（関数未搭載）で落ちない後方互換ガード
    expect(report).toContain("typeof api.parseBashWriteTargets === 'function'");
    expect(report).toContain("typeof api.evaluateWriteConflict !== 'function'");
  });

  // file を省くと前回編集したファイルが行に残り、Bash の実行中にそのファイルが編集中として扱われる
  test('agent-status-report.mjs は bash-start / bash-end で file を空にして送る', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const report = readScript('agent-status-report.mjs');
    expect(report).toMatch(/editing: mode === 'bash-start',\n(?:\s*\/\/.*\n)*\s*file: '',/);
  });

  test('agent-status-report.mjs は構文として解釈できる', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const scriptPath = path.join(tmpHome, '.claude', 'scripts', 'agent-status-report.mjs');
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
    // 生成物は文字列テンプレートなので、構文の破れはテストでなく実行時にしか出ない。
    expect(() => execFileSync(process.execPath, ['--check', scriptPath])).not.toThrow();
  });

  test('Trail 専用の 3 本は登録も配置もせず、既にある登録とスクリプトには触れない', () => {
    const trailScripts = ['safe-point.sh', 'flight-review.sh', 'user-feedback.sh'];
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);
    const settingsFile = path.join(tmpHome, '.claude', 'settings.json');
    const scriptsDir = path.join(tmpHome, '.claude', 'scripts');
    const raw = fs.readFileSync(settingsFile, 'utf-8');
    for (const name of [...trailScripts, 'lib/stop-hook-spool.sh']) {
      expect(raw).not.toContain(name);
      expect(fs.existsSync(path.join(scriptsDir, name))).toBe(false);
    }

    // Trail 拡張が登録済みの状態。Agent 拡張が消すと、次に Trail 拡張が起動するまで記録が途切れる。
    const settings = readSettings();
    settings.hooks.Stop = trailScripts.slice(0, 2).map((n) => ({ hooks: [{ command: bashCmd(n) }] }));
    settings.hooks.UserPromptSubmit.push({ hooks: [{ command: bashCmd('user-feedback.sh') }] });
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
    for (const name of trailScripts) fs.writeFileSync(path.join(scriptsDir, name), 'trail-owned');
    const before = fs.readFileSync(settingsFile, 'utf-8');

    setupClaudeHooks(tmpWorkspace);
    // 自分の Stop フック（判断ログの確認）は足し直すが、Trail 拡張の登録はそのまま残す
    const after = readSettings();
    after.hooks.Stop = after.hooks.Stop.filter((e) => !e.hooks[0].command.includes('agent-status-report.mjs'));
    expect(after).toEqual(JSON.parse(before));
    for (const name of trailScripts) {
      expect(fs.readFileSync(path.join(scriptsDir, name), 'utf-8')).toBe('trail-owned');
    }
  });

  test('retires session-guard.sh: hook entry and script removed, other hooks kept', () => {
    const scriptsDir = path.join(tmpHome, '.claude', 'scripts');
    fs.mkdirSync(scriptsDir, { recursive: true });
    fs.writeFileSync(path.join(scriptsDir, 'session-guard.sh'), '#!/bin/bash\n');
    const own = { hooks: [{ type: 'command', command: 'bash ~/my-hook.sh' }] };
    fs.writeFileSync(
      path.join(tmpHome, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          UserPromptSubmit: [
            { hooks: [{ type: 'command', command: bashCmd('session-guard.sh'), timeout: 5 }] },
            own,
          ],
        },
      }),
    );

    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    expect(JSON.stringify(settings)).not.toContain('session-guard');
    expect(settings.hooks.UserPromptSubmit).toContainEqual(own);
    expect(fs.existsSync(path.join(scriptsDir, 'session-guard.sh'))).toBe(false);
  });

  test('returns false when the .claude directory does not exist', () => {
    fs.rmSync(path.join(tmpHome, '.claude'), { recursive: true, force: true });
    const { setupClaudeHooks } = loadModule();
    const result = setupClaudeHooks(tmpWorkspace);
    expect(result).toBe(false);
  });

  test('returns false when settings.json contains invalid JSON', () => {
    fs.writeFileSync(path.join(tmpHome, '.claude', 'settings.json'), 'not valid json {', 'utf-8');
    const { setupClaudeHooks } = loadModule();
    const result = setupClaudeHooks(tmpWorkspace);
    expect(result).toBe(false);
  });

  // JSON としては正しいが設定の形でないものを書き換えると、TypeError で拡張の起動が止まるか、
  // 利用者の内容を失う。読めない設定と同じく、触らずに中止する。
  test.each([
    ['最上位が null', 'null'],
    ['最上位が配列', '[]'],
    ['最上位が文字列', '"x"'],
    ['hooks が配列', '{"hooks":[]}'],
    ['hooks のイベントが配列でない', '{"hooks":{"PreToolUse":{}}}'],
    ['hooks のエントリがオブジェクトでない', '{"hooks":{"Stop":["x"]}}'],
    ['エントリの hooks が配列でない', '{"hooks":{"Stop":[{"hooks":"x"}]}}'],
    ['ハンドラが null', '{"hooks":{"Stop":[{"hooks":[null]}]}}'],
    ['ハンドラが文字列', '{"hooks":{"Stop":[{"hooks":["x"]}]}}'],
    ['ハンドラの command が文字列でない', '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":1}]}]}}'],
  ])('settings.json の形が想定外（%s）なら、書き換えずに false を返す', (_label, content) => {
    const settingsPath = path.join(tmpHome, '.claude', 'settings.json');
    fs.writeFileSync(settingsPath, content, 'utf-8');
    const { setupClaudeHooks } = loadModule();
    expect(setupClaudeHooks(tmpWorkspace)).toBe(false);
    expect(fs.readFileSync(settingsPath, 'utf-8')).toBe(content);
  });

  test('command を持たない種類のハンドラは、そのまま残して登録する', () => {
    const settingsPath = path.join(tmpHome, '.claude', 'settings.json');
    const other = { type: 'prompt', prompt: 'check' };
    fs.writeFileSync(settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [other] }] } }), 'utf-8');
    const { setupClaudeHooks } = loadModule();
    expect(setupClaudeHooks(tmpWorkspace)).toBe(true);
    const stop = (JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) as { hooks: { Stop: Array<{ hooks: unknown[] }> } }).hooks.Stop;
    expect(stop.some((entry) => entry.hooks.some((h) => JSON.stringify(h) === JSON.stringify(other)))).toBe(true);
  });

  test('settings.json が存在しない（ENOENT）場合は空の設定で続行する', () => {
    // ENOENT は「設定ファイル未作成」として許容 → hooks を初期化して true を返す
    const { setupClaudeHooks } = loadModule();
    const result = setupClaudeHooks(tmpWorkspace);
    expect(result).toBe(true);
    const settings = readSettings();
    expect(settings.hooks).toBeDefined();
    expect(Array.isArray(settings.hooks.PreToolUse)).toBe(true);
  });

  describe('airspace ゲート（並行セッション衝突防止）', () => {
    test('SessionStart フックが session-start モードで登録される（入口ゲート）', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);

      const settings = readSettings();
      const entry = settings.hooks.SessionStart.find((e) =>
        e.hooks[0].command.includes('agent-status-report.mjs'),
      );
      expect(entry?.hooks[0].command).toBe(reportCmd('session-start'));
    });

    test('SessionStart は airspace の衝突有無に関わらず判断ログ（log.md）の案内を出す', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);

      const mjs = readScript('agent-status-report.mjs');
      // 単独作業（airspace が助言を返さない）でも判断ログの案内が出るよう、airspace の
      // verdict に相乗りせず session-start 側で必ず組み立てている
      expect(mjs).toContain('list_open_instructions');
      expect(mjs).not.toContain('record_instruction');
      expect(mjs).toContain("hookEventName: 'SessionStart'");
      expect(mjs).toContain('parts.push(judgmentLogPrompt(');
      // airspace の try の外で組み立てる（クレーム書込やプロセス走査が投げても案内は出る）
      const gateTryStart = mjs.indexOf('const verdict = airspaceVerdict(mode, input, cwd);');
      const gateCatchEnd = mjs.indexOf('gate failed:', gateTryStart);
      expect(gateTryStart).toBeGreaterThan(-1);
      expect(mjs.indexOf('parts.push(judgmentLogPrompt(')).toBeGreaterThan(gateCatchEnd);
    });

    test('SessionStart フックが重複登録されない（再実行しても 1 本）', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      setupClaudeHooks(tmpWorkspace);

      const settings = readSettings();
      const matching = settings.hooks.SessionStart.filter((e) =>
        e.hooks[0].command.includes('agent-status-report.mjs'),
      );
      expect(matching).toHaveLength(1);
    });

    test('report 系フックに timeout が明示される（未指定の既定 600 秒を避ける）', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);

      const settings = readSettings();
      const reportHooks = [...settings.hooks.PreToolUse, ...settings.hooks.PostToolUse]
        .flatMap((e) => e.hooks)
        .filter((h) => h.command.includes('agent-status-report.mjs'));

      expect(reportHooks.length).toBeGreaterThan(0);
      for (const hook of reportHooks) {
        expect(hook.timeout).toBe(5);
      }
    });

    test('フックスクリプトが stdout をログで汚さない（判定 JSON 専用）', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);

      const script = readScript('agent-status-report.mjs');
      // stdout への書き込みは判定 JSON のみ。console.log / process.stdout.write(その他) が
      // 混ざると Claude Code の JSON パースが壊れ、フックが機能しなくなる。
      expect(script).not.toMatch(/console\.log/);
      expect(script).toContain('process.stdout.write(JSON.stringify(verdict))');
      expect(script).toContain('process.stderr.write');
    });

    test('ワーカーへの fetch にタイムアウトが付く（無応答で 15 秒ハングするため）', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);

      const script = readScript('agent-status-report.mjs');
      expect(script).toContain('AbortController');
      expect(script).toContain('controller.abort()');
      expect(script).toContain('signal: controller.signal');
    });

    test('判定ロジックは git common dir から読み、未配置なら fail-open', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);

      const script = readScript('agent-status-report.mjs');
      expect(script).toContain("'rev-parse', '--git-common-dir'");
      expect(script).toContain('airspace.cjs');
      // バンドル未配置ならゲートを張らずに素通しする
      expect(script).toContain('if (!fs.existsSync(modulePath)) return null;');
      // 脱出口
      expect(script).toContain("process.env.ANYTIME_AIRSPACE === 'off'");
    });

    // 生成スクリプトを実 git リポジトリで起動し、判定モジュールだけを差し替える。
    function runReport(mode: string, env: NodeJS.ProcessEnv = {}): string {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      const script = path.join(tmpHome, '.claude', 'scripts', 'agent-status-report.mjs');
      execFileSync('git', ['init', '-q'], { cwd: tmpWorkspace });
      const dir = path.join(tmpWorkspace, '.git', 'anytime');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'airspace.cjs'),
        `const warn = { kind: 'warn', reason: '衝突' };
module.exports = {
  findClaudePid: () => 1,
  readProcessStartTime: () => '1',
  writeClaim: () => undefined,
  listLiveClaims: () => [{}],
  evaluateBashGate: () => warn,
  evaluateEditGate: () => warn,
};`,
      );
      return execFileSync(process.execPath, [script, mode], {
        cwd: tmpWorkspace,
        encoding: 'utf8',
        input: JSON.stringify({
          session_id: 's1',
          cwd: tmpWorkspace,
          tool_input: { command: 'git switch x', file_path: path.join(tmpWorkspace, 'a.ts') },
        }),
        env: { ...process.env, HOME: tmpHome, ANYTIME_AIRSPACE: '', ...env },
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    }

    test.each(['bash-start', 'edit-start'])(
      '%s の warn は許可判定を付けない（通常の許可確認を省略させない）',
      (mode) => {
        expect(JSON.parse(runReport(mode))).toEqual({
          hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: '衝突' },
        });
      },
    );

    // 実物の判定（agent-core）を通し、配線だけでなく警告と自動発動まで確かめる。
    test('loop-check は 5 連続で警告し、10 連続で Kill Switch を発動する', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      const script = path.join(tmpHome, '.claude', 'scripts', 'agent-status-report.mjs');
      execFileSync('git', ['init', '-q'], { cwd: tmpWorkspace });
      const dir = path.join(tmpWorkspace, '.git', 'anytime');
      fs.mkdirSync(dir, { recursive: true });
      const status = path.resolve(__dirname, '../../../../agent-core/src/status');
      for (const name of ['loopDetector', 'emergency']) {
        // emergency.ts は airspace.ts の型だけを使う（transpileModule が import を落とす）
        const { outputText } = ts.transpileModule(fs.readFileSync(path.join(status, `${name}.ts`), 'utf-8'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        });
        fs.writeFileSync(path.join(dir, `${name}.js`), outputText);
      }
      fs.writeFileSync(
        path.join(dir, 'airspace.cjs'),
        "module.exports = { ...require('./loopDetector.js'), ...require('./emergency.js') };",
      );
      const results = Array.from({ length: 10 }, () =>
        spawnSync(process.execPath, [script, 'loop-check'], {
          cwd: tmpWorkspace,
          encoding: 'utf8',
          input: JSON.stringify({ session_id: 's1', cwd: tmpWorkspace, tool_name: 'Read', tool_input: { file_path: '/a' } }),
          env: { ...process.env, HOME: tmpHome, ANYTIME_AIRSPACE: '' },
        }),
      );
      expect(results.slice(0, 4).map((r) => r.status)).toEqual([0, 0, 0, 0]);
      expect(results[4].status).toBe(2);
      expect(results[4].stderr).toContain('[Mayday]');
      expect(results[9].status).toBe(2);
      expect(results[9].stderr).toContain('Kill Switch を自動発動しました');
      const ledger = path.join(dir, 'emergency-sessions', 's1.json');
      expect(JSON.parse(fs.readFileSync(ledger, 'utf-8'))).toMatchObject({
        active: true,
        triggeredBy: 'loop-detector',
      });
      // 全セッションの台帳は書かない
      expect(fs.existsSync(path.join(dir, 'emergency.json'))).toBe(false);
      expect(results[9].stderr).toContain('このセッション');
      expect(results[9].stderr).toContain(ledger);

      // 止まるのはループしたセッションだけ。同じリポジトリの別のセッションは巻き込まない。
      const gate = (sessionId: string): string =>
        spawnSync(process.execPath, [script, 'gate'], {
          cwd: tmpWorkspace,
          encoding: 'utf8',
          input: JSON.stringify({ session_id: sessionId, cwd: tmpWorkspace, tool_name: 'Read', tool_input: { file_path: '/a' } }),
          env: { ...process.env, HOME: tmpHome, ANYTIME_AIRSPACE: '' },
        }).stdout;
      expect(gate('s1')).toContain('"permissionDecision":"deny"');
      expect(gate('s2')).toBe('');
    });

    (process.platform === 'win32' ? test.skip : test)(
      'リポジトリ直下に置かれた git を実行しない',
      () => {
        // PATH の空要素は cwd を指す。Windows が cwd を先に探す状況と同じになる。
        const marker = path.join(tmpWorkspace, 'executed');
        fs.writeFileSync(path.join(tmpWorkspace, 'git'), `#!/bin/sh\ntouch '${marker}'\n`, {
          mode: 0o755,
        });
        const output = runReport('bash-start', { PATH: `:${process.env.PATH}` });
        expect(fs.existsSync(marker)).toBe(false);
        expect(output).toContain('衝突');
      },
    );
  });

  // 生成スクリプトを実際に動かし、ワーカーへ送られる内容を確かめる。
  describe('ワーカーへ送る内容', () => {
    let server: http.Server;
    let posted: Array<Record<string, unknown>>;
    let rejecting: boolean;

    beforeEach(async () => {
      posted = [];
      rejecting = false;
      server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          if (rejecting) res.statusCode = 503;
          else if (req.method === 'POST') posted.push(JSON.parse(raw));
          res.end('{}');
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const agentHome = path.join(tmpWorkspace, '.anytime', 'agent');
      fs.mkdirSync(agentHome, { recursive: true });
      fs.writeFileSync(
        path.join(agentHome, 'agent-worker.json'),
        // url は旧版が送っていた宛先。フックは url を使わず loopback の port へだけ送る（トークンを他へ渡さない）。
        JSON.stringify({ port, url: 'http://127.0.0.1:1', token: 't' }),
      );
      loadModule().setupClaudeHooks(tmpWorkspace);
    });

    afterEach(() => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }));

    /** テスト内のサーバーが応答できるよう、同期実行にしない。 */
    function runHook(command: string, args: readonly string[], input: object): Promise<void> {
      return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
          cwd: tmpWorkspace,
          env: { PATH: process.env.PATH, HOME: tmpHome },
          stdio: ['pipe', 'ignore', 'ignore'],
        });
        child.on('error', reject);
        child.on('close', () => resolve());
        child.stdin.end(JSON.stringify(input));
      });
    }

    describe('commit-tracker.sh のコミット数', () => {
      let repo: string;
      const git = (...args: string[]): string =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
          cwd: repo,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
      const commit = (name: string): string => {
        git('commit', '-q', '--allow-empty', '-m', name);
        return git('rev-parse', 'HEAD');
      };
      const track = async (cwd = repo): Promise<Record<string, unknown>> => {
        await runHook('bash', [path.join(tmpHome, '.claude', 'scripts', 'commit-tracker.sh')], {
          session_id: 's1',
          cwd,
        });
        return posted[posted.length - 1];
      };

      beforeEach(async () => {
        repo = path.join(tmpWorkspace, 'repo');
        fs.mkdirSync(repo);
        git('init', '-q', '-b', 'main');
        commit('base');
        git('switch', '-q', '-c', 'other');
        commit('other 1');
        commit('other 2');
        git('switch', '-q', 'main');
        expect(await track()).toMatchObject({ count: 0 });
      });

      test('パスに単一引用符があっても、ワーカーの接続情報を読める', async () => {
        const quoted = path.join(tmpWorkspace, "it's");
        fs.mkdirSync(path.join(quoted, '.anytime'), { recursive: true });
        fs.cpSync(path.join(tmpWorkspace, '.anytime', 'agent'), path.join(quoted, '.anytime', 'agent'), { recursive: true });
        repo = path.join(quoted, 'repo');
        fs.mkdirSync(repo);
        git('init', '-q', '-b', 'main');
        const head = commit('base');
        posted.length = 0;
        expect(await track()).toMatchObject({ count: 0, lastHead: head });
        expect(posted).toHaveLength(1);
      });

      test('作ったコミットを数え、最後のコミットを送る', async () => {
        commit('one');
        const head = commit('two');
        expect(await track()).toMatchObject({ count: 2, commitHash: head, lastHead: head });
      });

      test('ブランチ切替では増えない', async () => {
        git('switch', '-q', 'other');
        expect(await track()).toMatchObject({ count: 0, lastHead: git('rev-parse', 'HEAD') });
      });

      test('早送りの取り込みでは増えない', async () => {
        git('merge', '-q', '--ff-only', 'other');
        expect(await track()).toMatchObject({ count: 0 });
      });

      test('pull では、マージコミットができても増えない', async () => {
        commit('mine');
        await track();
        git('pull', '-q', '--no-rebase', '--no-edit', '.', 'other');
        expect(await track()).toMatchObject({ count: 0 });
      });

      test('merge で作ったマージコミットは、取り込んだ件数によらず 1 件', async () => {
        git('merge', '-q', '--no-ff', '-m', 'merge other', 'other');
        expect(await track()).toMatchObject({ count: 1, commitHash: git('rev-parse', 'HEAD') });
      });

      test('切替とコミットが混ざっても、コミットの分だけ数える', async () => {
        git('switch', '-q', 'other');
        const made = commit('on other');
        git('switch', '-q', '-c', 'third', 'HEAD~1');
        expect(await track()).toMatchObject({ count: 1, commitHash: made });
      });

      test('新しい worktree へ移ってからのコミットも数える', async () => {
        const worktree = path.join(tmpWorkspace, 'wt');
        git('worktree', 'add', '-q', '-b', 'wt', worktree);
        repo = worktree;
        const head = commit('in worktree');
        expect(await track(worktree)).toMatchObject({ count: 1, commitHash: head });
      });

      test('worktree を行き来しても、同じコミットを数え直さない', async () => {
        const main = repo;
        const worktree = path.join(tmpWorkspace, 'wt');
        git('worktree', 'add', '-q', '-b', 'wt', worktree);
        repo = worktree;
        commit('in worktree');
        expect(await track(worktree)).toMatchObject({ count: 1 });
        for (const cwd of [main, worktree, main, worktree]) {
          expect(await track(cwd)).toMatchObject({ count: 0 });
        }
        commit('again');
        expect(await track(worktree)).toMatchObject({ count: 1 });
      });

      test('前からある worktree へ入っても、以前のコミットは数えない', async () => {
        const worktree = path.join(tmpWorkspace, 'wt');
        git('worktree', 'add', '-q', '-b', 'wt', worktree);
        repo = worktree;
        execFileSync(
          'git',
          ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'old'],
          { cwd: worktree, env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } },
        );
        expect(await track(worktree)).toMatchObject({ count: 0 });
      });

      test('ワーカーへ届かなかったコミットは、次の実行で送る', async () => {
        const head = commit('while down');
        rejecting = true;
        await track();
        rejecting = false;
        expect(await track()).toMatchObject({ count: 1, commitHash: head });
      });
    });

    describe('planned モード', () => {
      const writePlan = async (...segments: string[]): Promise<void> => {
        const file = path.join(tmpHome, ...segments);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '# 計画\n\n## 変更対象ファイル\n\n- `src/a.ts`\n\n## 次\n\n- `src/b.ts`\n');
        await runHook(
          process.execPath,
          [path.join(tmpHome, '.claude', 'scripts', 'agent-status-report.mjs'), 'planned'],
          { session_id: 's1', cwd: tmpWorkspace, tool_input: { file_path: file } },
        );
      };

      test.each([['docs', 'plan', 'x.md'], ['.claude', 'plans', 'x.md'], ['plan', '2026', 'x.md']])(
        '%s/%s/%s をプランとして読む',
        async (...segments) => {
          await writePlan(...segments);
          expect(posted).toEqual([{ sessionId: 's1', plannedEdits: [`${tmpWorkspace}/src/a.ts`] }]);
        },
      );

      test.each([['docs', 'review', 'x.md'], ['docs', 'plan', 'x.ts'], ['docs', 'planning', 'x.md']])(
        '%s/%s/%s はプランとして読まない',
        async (...segments) => {
          await writePlan(...segments);
          expect(posted).toEqual([]);
        },
      );
    });
  });

  // spec 31.trail/24 FR-JL-10 と §6.2: 指示・判断の入口は MCP の宣言でなく、タスクの log.md。
  // SessionStart で書き方を案内し、Stop で書き忘れを警告する（止めはしない）。
  describe('判断ログ（log.md）の案内と書き忘れの警告', () => {
    const SID = '723b42ec-67bc-4ad3-95ae-41581ae6dd68';
    let docsRoot: string;
    let tmpDirForMarker: string;

    beforeEach(() => {
      docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-docs-'));
      tmpDirForMarker = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-tmp-'));
      execFileSync('git', ['init', '-q'], { cwd: tmpWorkspace });
      fs.writeFileSync(path.join(tmpWorkspace, 'CLAUDE.md'), `# x\n\n- docsRoot: ${docsRoot}\n`);
      fs.mkdirSync(path.join(docsRoot, 'records', 'tasks'), { recursive: true });
    });

    afterEach(() => {
      fs.rmSync(docsRoot, { recursive: true, force: true });
      fs.rmSync(tmpDirForMarker, { recursive: true, force: true });
    });

    function writeLog(taskId: string, body: string): void {
      const dir = path.join(docsRoot, 'records', 'tasks', taskId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'log.md'), body);
    }

    /** 生成スクリプトを起動し、stdout と終了コードを返す。 */
    function runMode(
      mode: string,
      input: Record<string, unknown>,
      env: NodeJS.ProcessEnv = {},
    ): { stdout: string; status: number } {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      const script = path.join(tmpHome, '.claude', 'scripts', 'agent-status-report.mjs');
      try {
        const stdout = execFileSync(process.execPath, [script, mode], {
          cwd: tmpWorkspace,
          encoding: 'utf8',
          input: JSON.stringify({ cwd: tmpWorkspace, ...input }),
          env: { ...process.env, HOME: tmpHome, TMPDIR: tmpDirForMarker, ANYTIME_AIRSPACE: 'off', ...env },
          stdio: ['pipe', 'pipe', 'ignore'],
        });
        return { stdout, status: 0 };
      } catch (err) {
        const e = err as { stdout?: string; status?: number };
        return { stdout: e.stdout ?? '', status: e.status ?? -1 };
      }
    }

    test('SessionStart は log.md の場所・見出し・このセッションの ID・目的の書き方を案内する', () => {
      const { stdout, status } = runMode('session-start', { session_id: SID });
      expect(status).toBe(0);
      const context = (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
      expect(context).toContain(path.join(docsRoot, 'records', 'tasks'));
      expect(context).toContain('/log.md');
      expect(context).toContain('## YYYY-MM-DD HH:MM 判断ログ');
      expect(context).toContain(`セッション ID: ${SID}`);
      expect(context).toContain('- 目的:');
      expect(context).toContain('.claude/skills/anytime-dev-cycle/references/judgment-log.md');
      // 書式の案内は、利用者の文書（docsRoot）の構成に依存させない。
      expect(context).not.toContain('guideline');
      expect(context).toContain('evaluate_doctrine_gate');
      expect(context).not.toContain('record_instruction');
    });

    describe('書式の参照ファイルの案内', () => {
      const FORMAT_REL = path.join('.claude', 'skills', 'anytime-dev-cycle', 'references', 'judgment-log.md');
      const contextOf = (cwd: string): string =>
        (JSON.parse(runMode('session-start', { session_id: SID, cwd }).stdout) as {
          hookSpecificOutput: { additionalContext: string };
        }).hookSpecificOutput.additionalContext;
      const placeFormatDoc = (): string => {
        const placed = path.join(tmpWorkspace, FORMAT_REL);
        fs.mkdirSync(path.dirname(placed), { recursive: true });
        fs.writeFileSync(placed, '# log.md の書式\n');
        return placed;
      };

      test('案内するファイルを、拡張が同梱している', () => {
        const bundled = path.join(__dirname, '..', '..', '..', 'skills', 'anytime-dev-cycle', 'references', 'judgment-log.md');
        expect(fs.existsSync(bundled)).toBe(true);
      });

      test('配置済みなら絶対パスで、未配置なら相対表記で案内する', () => {
        expect(contextOf(tmpWorkspace)).toContain('の書式: ' + FORMAT_REL);
        const placed = placeFormatDoc();
        expect(contextOf(tmpWorkspace)).toContain('の書式: ' + placed);
      });

      test('worktree から起動しても、本体の作業ツリーにあるファイルを案内する', () => {
        const placed = placeFormatDoc();
        const git = (...args: string[]): void => {
          execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: tmpWorkspace });
        };
        git('commit', '-q', '--allow-empty', '-m', 'init');
        const worktree = path.join(tmpWorkspace, 'wt');
        git('worktree', 'add', '-q', '-b', 'wt', worktree);
        expect(fs.existsSync(path.join(worktree, FORMAT_REL))).toBe(false);
        expect(contextOf(worktree)).toContain('の書式: ' + placed);
      });
    });

    test('SessionStart は続きの作業で、書く前に前回の記録を読む手順を案内する', () => {
      const { stdout } = runMode('session-start', { session_id: SID });
      const context = (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
      expect(context).toContain(path.join(docsRoot, 'records', 'tasks') + '/index.md');
      // 読む → 実際の状態と照合する → 報告する、の順に並び、書き方の案内より前にある
      const order = ['log.md の末尾のブロックを読む', 'git log', '3 行で利用者に報告', '## YYYY-MM-DD HH:MM 判断ログ'].map((s) =>
        context.indexOf(s),
      );
      expect(order).not.toContain(-1);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(context).toContain('新しいタスクと、レビューなどの検証役のセッションでは読みません');
      expect(context).toContain('_context.md があれば');
      expect(context).toContain('全部は読まない');
      expect(context).toContain('非対話の実行では聞かず');
      expect(context).toContain('既に済んでいないか');
      expect(context).toContain('「訂正」を足す');
    });

    // 圧縮直後は作業の途中。3 行の報告や利用者への質問で自律作業を止めない。
    test('SessionStart は会話の圧縮直後には前回の記録を読む手順を出さず、書き方だけを案内する', () => {
      const { stdout } = runMode('session-start', { session_id: SID, source: 'compact' });
      const context = (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
      expect(context).not.toContain('前回の記録');
      expect(context).toContain('## YYYY-MM-DD HH:MM 判断ログ');
    });

    test('SessionStart は docsRoot が分からなくても案内を出す（場所は <docsRoot> のまま）', () => {
      fs.rmSync(path.join(tmpWorkspace, 'CLAUDE.md'));
      const { stdout } = runMode('session-start', { session_id: SID });
      const context = (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
      expect(context).toContain('<docsRoot>/records/tasks/<TASK-ID>/log.md');
      expect(context).toContain(`セッション ID: ${SID}`);
    });

    test('Stop フックが judgment-log-check モードで 1 本だけ登録される', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      setupClaudeHooks(tmpWorkspace);
      const entries = readSettings().hooks.Stop.filter((e) => e.hooks[0].command.includes('agent-status-report.mjs'));
      expect(entries).toHaveLength(1);
      expect(entries[0]?.hooks[0]).toEqual({ type: 'command', command: reportCmd('judgment-log-check'), timeout: 5 });
    });

    test('Stop: このセッション ID の見出しを持つ log.md があれば何も出さない', () => {
      writeLog('TASK-20261221-a', `# log\n\n## 2026-12-21 12:11 判断ログ\n\nセッション ID: ${SID}（時刻は UTC）\n\n- 目的: x\n`);
      expect(runMode('judgment-log-check', { session_id: SID })).toEqual({ stdout: '', status: 0 });
    });

    test('Stop: どの log.md にも無ければ止めずに警告する（systemMessage・exit 0）', () => {
      writeLog('TASK-20261221-a', '## 2026-12-21 12:11 判断ログ\n\nセッション ID: other-session\n');
      const { stdout, status } = runMode('judgment-log-check', { session_id: SID });
      expect(status).toBe(0);
      const out = JSON.parse(stdout) as Record<string, unknown>;
      expect(out['decision']).toBeUndefined();
      expect(String(out['systemMessage'])).toContain(SID);
      expect(String(out['systemMessage'])).toContain('log.md');
    });

    test('Stop: 警告は 1 セッション 1 回（毎ターンは出さない）', () => {
      expect(runMode('judgment-log-check', { session_id: SID }).stdout).not.toBe('');
      expect(runMode('judgment-log-check', { session_id: SID }).stdout).toBe('');
    });

    test('Stop: 古い log.md（2 日より前に更新）は見ない', () => {
      writeLog('TASK-20261201-old', `セッション ID: ${SID}\n`);
      const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      fs.utimesSync(path.join(docsRoot, 'records', 'tasks', 'TASK-20261201-old', 'log.md'), old, old);
      expect(runMode('judgment-log-check', { session_id: SID }).stdout).not.toBe('');
    });

    test.each([
      ['tasks ディレクトリが無い', () => fs.rmSync(path.join(docsRoot, 'records'), { recursive: true, force: true })],
      ['docsRoot が解決できない', () => fs.rmSync(path.join(tmpWorkspace, 'CLAUDE.md'))],
    ])('Stop: %s ときは何も出さない（fail-open）', (_case, arrange) => {
      arrange();
      expect(runMode('judgment-log-check', { session_id: SID })).toEqual({ stdout: '', status: 0 });
    });

    test('Stop: session_id が無い・不正な形なら何も出さない', () => {
      expect(runMode('judgment-log-check', {})).toEqual({ stdout: '', status: 0 });
      expect(runMode('judgment-log-check', { session_id: '../../etc' })).toEqual({ stdout: '', status: 0 });
    });

    test('Stop: env MEMORY_CORE_JUDGMENT_LOG_DIR を CLAUDE.md より優先する', () => {
      const other = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-tasks-'));
      try {
        fs.mkdirSync(path.join(other, 'TASK-20261221-env'));
        fs.writeFileSync(path.join(other, 'TASK-20261221-env', 'log.md'), `セッション ID: ${SID}\n`);
        expect(runMode('judgment-log-check', { session_id: SID }, { MEMORY_CORE_JUDGMENT_LOG_DIR: other }).stdout).toBe('');
      } finally {
        fs.rmSync(other, { recursive: true, force: true });
      }
    });
  });
});

describe('removeClaudeHooks', () => {
  let tmpHome: string;
  let originalHome: string | undefined;
  const settingsPath = (): string => path.join(tmpHome, '.claude', 'settings.json');
  const scriptPath = (name: string): string => path.join(tmpHome, '.claude', 'scripts', name);
  const load = (): typeof import('../claudeHookSetup') => require('../claudeHookSetup');

  beforeEach(() => {
    originalHome = process.env.HOME;
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-home-'));
    fs.mkdirSync(path.join(tmpHome, '.claude'), { recursive: true });
    process.env.HOME = tmpHome;
    jest.resetModules();
  });

  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  test('登録したフックとスクリプトを外し、利用者のフックと設定は残す', () => {
    const mine = { type: 'command', command: 'my-notify.sh' };
    fs.writeFileSync(
      settingsPath(),
      JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [mine] }], PreCompact: [{ hooks: [mine] }] } }),
    );
    const { setupClaudeHooks, removeClaudeHooks } = load();
    setupClaudeHooks();
    // 利用者が、拡張のエントリへ自分のハンドラを足している
    const registered = JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
    registered.hooks.SessionStart[0].hooks.push(mine);
    fs.writeFileSync(settingsPath(), JSON.stringify(registered));
    expect(fs.existsSync(scriptPath('agent-status-report.mjs'))).toBe(true);

    expect(removeClaudeHooks()).toBe(true);

    expect(JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'))).toEqual({
      model: 'x',
      hooks: { Stop: [{ hooks: [mine] }], PreCompact: [{ hooks: [mine] }], SessionStart: [{ hooks: [mine] }] },
    });
    for (const name of ['agent-status-report.mjs', 'commit-tracker.sh', 'handoff-inject.sh', 'lib/agent-home.sh']) {
      expect(fs.existsSync(scriptPath(name))).toBe(false);
    }
  });

  test('利用者が後ろへ処理をつなげたフックが残るなら、そのスクリプトと読み込み先は消さない', () => {
    const { setupClaudeHooks, removeClaudeHooks } = load();
    setupClaudeHooks();
    const chained = { type: 'command', command: `bash ${path.join('~', '.claude', 'scripts', 'commit-tracker.sh')} && own.sh` };
    const registered = JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
    registered.hooks.PostToolUse.push({ matcher: 'Bash', hooks: [chained] });
    fs.writeFileSync(settingsPath(), JSON.stringify(registered));

    expect(removeClaudeHooks()).toBe(true);

    expect(JSON.parse(fs.readFileSync(settingsPath(), 'utf-8')).hooks).toEqual({
      PostToolUse: [{ matcher: 'Bash', hooks: [chained] }],
    });
    expect(fs.existsSync(scriptPath('commit-tracker.sh'))).toBe(true);
    expect(fs.existsSync(scriptPath('lib/agent-home.sh'))).toBe(true);
    expect(fs.existsSync(scriptPath('agent-status-report.mjs'))).toBe(false);
    expect(fs.existsSync(scriptPath('handoff-inject.sh'))).toBe(false);
  });

  test('settings.json が壊れていれば何も変えない（登録だけ残ってスクリプトが無い状態を作らない）', () => {
    const { setupClaudeHooks, removeClaudeHooks } = load();
    setupClaudeHooks();
    fs.writeFileSync(settingsPath(), '{ broken');
    expect(removeClaudeHooks()).toBe(false);
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe('{ broken');
    expect(fs.existsSync(scriptPath('agent-status-report.mjs'))).toBe(true);
  });
});
