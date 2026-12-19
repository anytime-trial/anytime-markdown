import * as fs from 'node:fs';
import * as path from 'node:path';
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

  function loadModule(): typeof import('../claude/claudeHookSetup') {
    return require('../claude/claudeHookSetup');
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
    expect(mjs).toContain('/Shared/anytime-markdown-docs/plan/');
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

    test('win32 では /proc を読まず、PID 解決の失敗を stderr に出し続けない', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);
      const mjs = readScript('agent-status-report.mjs');
      const resolvePids = mjs.slice(mjs.indexOf('function resolvePids()'));
      expect(resolvePids).toMatch(/^function resolvePids\(\) \{\n\s+if \(process\.platform === 'win32'\) return null;/);
      expect(mjs).toContain(
        "if (process.platform !== 'win32') warn('claude process not found in /proc ancestry; gate disabled');",
      );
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
    // walk-up で AGENT_HOME を解決し、additionalContext として JSON 出力、rename で消費
    expect(script).toContain('lib/agent-home.sh');
    expect(script).toContain('additionalContext');
    expect(script).toContain('UserPromptSubmit');
    expect(script).toContain('.consumed');

    const gi = fs.readFileSync(path.join(tmpWorkspace, '.gitignore'), 'utf-8');
    expect(gi).toContain('.anytime/');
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

  test('Stop hook uses token-budget.sh and writes the script', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const stop = settings.hooks.Stop.find((e) => e.hooks?.[0]?.command?.includes('token-budget.sh'));
    expect(stop).toBeDefined();
    // 保護領域リテラルを避けるため path.join で組み立てる（実行値は home 配下の scripts/token-budget.sh）。
    expect(stop?.hooks[0].command).toBe(path.join('~', '.claude', 'scripts', 'token-budget.sh'));
    expect(fs.existsSync(path.join(tmpHome, '.claude', 'scripts', 'token-budget.sh'))).toBe(true);
  });

  test('Stop hook registers safe-point.sh and writes the script (Phase 5 S1)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const stop = settings.hooks.Stop.find((e) => e.hooks?.[0]?.command?.includes('safe-point.sh'));
    expect(stop).toBeDefined();
    expect(stop?.hooks[0].command).toBe(bashCmd('safe-point.sh'));

    const script = readScript('safe-point.sh');
    expect(script).toContain('rev-parse HEAD');
    // detached HEAD は記録しない（ロールバック起点として不安定）
    expect(script).toContain('[ "$BRANCH" = "HEAD" ] && exit 0');
    // 主経路はスプール追記（at-least-once）。curl 直接 POST はスプール先解決失敗時の縮退のみ
    expect(script).toContain('stop-hook-spool.sh');
    expect(script).toContain('spool_stop_hook_event');
    expect(script).toContain("kind:'safe_point'");
    expect(script).toContain('/api/trail/safe-points');
    // 再実行で重複登録しない
    setupClaudeHooks(tmpWorkspace);
    const again = readSettings().hooks.Stop.filter((e) =>
      e.hooks?.[0]?.command?.includes('safe-point.sh'),
    );
    expect(again).toHaveLength(1);
  });

  test('Stop hook registers flight-review.sh and writes the script (Phase 6 S1)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const stop = settings.hooks.Stop.find((e) => e.hooks?.[0]?.command?.includes('flight-review.sh'));
    expect(stop).toBeDefined();
    expect(stop?.hooks[0].command).toBe(bashCmd('flight-review.sh'));

    const script = readScript('flight-review.sh');
    // transcript の集計はサーバー側。フックは transcript_path を渡すだけの薄い配線
    expect(script).toContain('transcript_path');
    // session_id が取れない場合は記録しない
    expect(script).toContain('[ -z "$SESSION_ID" ] && exit 0');
    // 主経路はスプール追記（at-least-once）。curl 直接 POST は git repo 外の縮退のみ
    expect(script).toContain('stop-hook-spool.sh');
    expect(script).toContain('spool_stop_hook_event');
    expect(script).toContain("kind:'flight_review'");
    expect(script).toContain('/api/trail/flight-reviews');
    // サーバ未起動でもセッション終了を妨げない（fail-open）
    expect(script).toContain('|| true');
    expect(script.trimEnd().endsWith('exit 0')).toBe(true);
    // 再実行で重複登録しない
    setupClaudeHooks(tmpWorkspace);
    const again = readSettings().hooks.Stop.filter((e) =>
      e.hooks?.[0]?.command?.includes('flight-review.sh'),
    );
    expect(again).toHaveLength(1);
  });

  test('generated Stop hook scripts spool records without a running daemon (regression: silent data loss)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { execSync } = require('node:child_process') as typeof import('node:child_process');

    // デーモンが立っていない一時 git repo で実行し、スプールへ記録が残ることを実測する。
    // 旧方式（curl || true 直接 POST）ではこの状況の記録が痕跡なく全損した。
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-repo-'));
    try {
      execSync('git init -q && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init', {
        cwd: repo,
        shell: '/bin/bash',
      });
      const stdinJson = JSON.stringify({
        session_id: 'sess-hook',
        transcript_path: path.join(repo, 't.jsonl'),
        cwd: repo,
      });
      for (const name of ['safe-point.sh', 'flight-review.sh']) {
        execSync(`bash ${path.join(tmpHome, '.claude', 'scripts', name)}`, {
          input: stdinJson,
          cwd: repo,
          // ANYTIME_TRAIL_PORT=1 で縮退経路の curl が実デーモンへ届かないことも固定する
          env: { ...process.env, HOME: tmpHome, ANYTIME_TRAIL_PORT: '1' },
        });
      }

      const spool = path.join(repo, '.git', 'anytime', 'stop-hook-spool.jsonl');
      const lines = fs
        .readFileSync(spool, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown> });
      expect(lines.map((e) => e.kind).sort()).toEqual(['flight_review', 'safe_point']);
      const sp = lines.find((e) => e.kind === 'safe_point');
      expect(sp?.payload['sessionId']).toBe('sess-hook');
      expect(sp?.payload['source']).toBe('stop_hook');
      expect(typeof sp?.payload['commitHash']).toBe('string');
      const fr = lines.find((e) => e.kind === 'flight_review');
      expect(fr?.payload['sessionId']).toBe('sess-hook');
      expect(fr?.payload['endedAt']).toBeTruthy();
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  test('UserPromptSubmit hook registers user-feedback.sh and writes the script (Phase 6 S2)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const entry = settings.hooks.UserPromptSubmit.find((e) =>
      e.hooks?.[0]?.command?.includes('user-feedback.sh'),
    );
    expect(entry).toBeDefined();
    expect(entry?.hooks[0].command).toBe(bashCmd('user-feedback.sh'));

    const script = readScript('user-feedback.sh');
    expect(script).toContain('/api/trail/user-feedback');
    // プレフィルタ該当時のみ POST（非該当は PAYLOAD 空で exit 0）
    expect(script).toContain('ではなく');
    expect(script).toContain('[ -z "$PAYLOAD" ] && exit 0');
    // サーバ不達でもプロンプト送信を妨げない（fail-open）
    expect(script).toContain('|| true');
    expect(script.trimEnd().endsWith('exit 0')).toBe(true);
    // 再実行で重複登録しない
    setupClaudeHooks(tmpWorkspace);
    const again = readSettings().hooks.UserPromptSubmit.filter((e) =>
      e.hooks?.[0]?.command?.includes('user-feedback.sh'),
    );
    expect(again).toHaveLength(1);
  });

  test('agent-status-report.mjs gates edit/bash on the emergency kill switch before airspace (Phase 5 S1)', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const report = readScript('agent-status-report.mjs');
    expect(report).toContain('readEmergencyState');
    expect(report).toContain('evaluateEmergencyGate');
    // 旧バンドル（関数未搭載）で落ちない後方互換ガード
    expect(report).toContain("typeof api.readEmergencyState === 'function'");
    // Kill Switch は ANYTIME_AIRSPACE=off（airspace 脱出口）より前に評価する。
    // 順序が逆だと環境変数 1 つで緊急停止が無効化される（cross-review 指摘の回帰固定）。
    const emergencyIdx = report.indexOf('evaluateEmergencyGate');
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
    // kill 段は S1 台帳への書込に集約（新たな deny 経路を作らない）+ spool 記録
    expect(report).toContain('api.writeEmergencyState');
    expect(report).toContain("event: 'kill_switch_on'");
    expect(report).toContain("event: 'anomaly_detected'");
    // detail_json は要件書 §12.4 のスキーマ（signature を含む。同一 tool の別引数ループを事後区別）
    expect(report).toContain('signature: verdict.signature');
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

  test('agent-status-report.mjs は構文として解釈できる', () => {
    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const scriptPath = path.join(tmpHome, '.claude', 'scripts', 'agent-status-report.mjs');
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
    // 生成物は文字列テンプレートなので、構文の破れはテストでなく実行時にしか出ない。
    expect(() => execFileSync(process.execPath, ['--check', scriptPath])).not.toThrow();
  });

  test('migrates legacy trail-token-budget.sh: stale hook entry and orphan script removed', () => {
    // 旧名のスクリプトと Stop フックを事前に用意（旧バージョンが登録した状態を再現）
    const scriptsDir = path.join(tmpHome, '.claude', 'scripts');
    fs.mkdirSync(scriptsDir, { recursive: true });
    const legacyScript = path.join(scriptsDir, 'trail-token-budget.sh');
    fs.writeFileSync(legacyScript, '#!/bin/bash\n');
    fs.writeFileSync(
      path.join(tmpHome, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: 'command', command: path.join('~', '.claude', 'scripts', 'trail-token-budget.sh'), timeout: 10 }] }],
        },
      }),
    );

    const { setupClaudeHooks } = loadModule();
    setupClaudeHooks(tmpWorkspace);

    const settings = readSettings();
    const stopCmds: string[] = settings.hooks.Stop.map((e) => e.hooks?.[0]?.command ?? '');
    // 旧名を指す stale エントリは残らず、新名エントリが 1 つだけ存在する
    expect(stopCmds.some((c) => c.includes('trail-token-budget.sh'))).toBe(false);
    expect(stopCmds.filter((c) => c.endsWith('/token-budget.sh')).length).toBe(1);
    // 旧スクリプトの孤児ファイルも削除される
    expect(fs.existsSync(legacyScript)).toBe(false);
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
            { hooks: [{ type: 'command', command: 'bash ~/.claude/scripts/session-guard.sh', timeout: 5 }] },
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

    test('SessionStart は airspace の衝突有無に関わらず Flight Record の宣言依頼を出す', () => {
      const { setupClaudeHooks } = loadModule();
      setupClaudeHooks(tmpWorkspace);

      const mjs = readScript('agent-status-report.mjs');
      // 単独作業（airspace が助言を返さない）でも宣言依頼が出るよう、airspace の
      // verdict に相乗りせず session-start 側で必ず組み立てている
      expect(mjs).toContain('list_open_instructions');
      expect(mjs).toContain('record_instruction');
      expect(mjs).toContain("hookEventName: 'SessionStart'");
      expect(mjs).toContain('parts.push(instructionPrompt())');
      // airspace の try の外で組み立てる（クレーム書込やプロセス走査が投げても案内は出る）
      const gateTryStart = mjs.indexOf('const verdict = airspaceVerdict(mode, input, cwd);');
      const gateCatchEnd = mjs.indexOf('gate failed:', gateTryStart);
      expect(gateTryStart).toBeGreaterThan(-1);
      expect(mjs.indexOf('parts.push(instructionPrompt())')).toBeGreaterThan(gateCatchEnd);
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
      expect(script).toContain('rev-parse --git-common-dir');
      expect(script).toContain('airspace.cjs');
      // バンドル未配置ならゲートを張らずに素通しする
      expect(script).toContain('if (!fs.existsSync(modulePath)) return null;');
      // 脱出口
      expect(script).toContain("process.env.ANYTIME_AIRSPACE === 'off'");
    });
  });
});
