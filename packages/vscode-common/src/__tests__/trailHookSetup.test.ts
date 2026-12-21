import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// 本番ホームへ書き込まないよう homedir を差し替える（claudeHookSetup.test.ts と同じ方式）。
jest.mock('node:os', () => {
  const actual: typeof import('node:os') = jest.requireActual('node:os');
  return {
    ...actual,
    homedir: () => {
      const h = process.env.HOME;
      if (!h) throw new Error('HOME not set in test environment - refusing fallback to real home');
      return h;
    },
  };
});

type Entry = { matcher?: string; hooks: Array<{ command: string; timeout?: number }> };
type Settings = { hooks: Record<string, Entry[]>; [key: string]: unknown };

const TRAIL_STOP = ['safe-point.sh', 'flight-review.sh'];

describe('setupTrailHooks', () => {
  let home: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-hook-home-'));
    fs.mkdirSync(path.join(home, '.claude'));
    process.env.HOME = home;
    jest.resetModules();
  });

  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const settingsPath = (): string => path.join(home, '.claude', 'settings.json');
  const scriptPath = (name: string): string => path.join(home, '.claude', 'scripts', name);
  const read = (): Settings => JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
  const write = (value: unknown): void => fs.writeFileSync(settingsPath(), JSON.stringify(value));
  const commands = (s: Settings, event: string): string[] =>
    (s.hooks[event] ?? []).flatMap((e) => e.hooks.map((h) => h.command));
  const readScript = (name: string): string => fs.readFileSync(scriptPath(name), 'utf-8');
  const bashCmd = (name: string): string => `bash ${path.join('~', '.claude', 'scripts', name)}`;
  const setupTrail = (): boolean =>
    (require('../claude/trailHookSetup') as typeof import('../claude/trailHookSetup')).setupTrailHooks();
  const setupAgent = (): boolean =>
    (require('../claude/claudeHookSetup') as typeof import('../claude/claudeHookSetup')).setupClaudeHooks();

  test('Trail 専用の 3 本だけを登録し、スクリプトと spool ライブラリを配置する', () => {
    expect(setupTrail()).toBe(true);
    const s = read();
    expect(Object.keys(s.hooks).sort()).toEqual(['Stop', 'UserPromptSubmit']);
    expect(commands(s, 'Stop').map((c) => path.basename(c))).toEqual(TRAIL_STOP);
    expect(commands(s, 'UserPromptSubmit').map((c) => path.basename(c))).toEqual(['user-feedback.sh']);
    for (const name of [...TRAIL_STOP, 'user-feedback.sh']) {
      // 設定ポートを焼き込まない。別ウィンドウの daemon が使っていると、記録がその DB に混ざる。
      expect(readScript(name)).not.toContain('19841');
    }
    expect(fs.existsSync(scriptPath('lib/trail-server-url.cjs'))).toBe(true);
    expect(fs.existsSync(scriptPath('lib/stop-hook-spool.sh'))).toBe(true);
    expect(fs.existsSync(scriptPath('agent-status-report.mjs'))).toBe(false);
  });

  test.each([
    ['Agent → Trail', ['agent', 'trail']],
    ['Trail → Agent', ['trail', 'agent']],
    ['交互に繰り返し', ['agent', 'trail', 'agent', 'trail']],
  ])('両方の拡張が登録しても 1 本ずつになる: %s', (_name, order) => {
    for (const who of order) expect(who === 'agent' ? setupAgent() : setupTrail()).toBe(true);
    const s = read();
    for (const name of TRAIL_STOP) {
      expect(commands(s, 'Stop').filter((c) => c.includes(name))).toHaveLength(1);
    }
    const prompts = commands(s, 'UserPromptSubmit');
    expect(prompts.filter((c) => c.includes('user-feedback.sh'))).toHaveLength(1);
    expect(prompts.filter((c) => c.includes('handoff-inject.sh'))).toHaveLength(1);
    expect(s.hooks.PreToolUse.length).toBeGreaterThan(0);
  });

  test.each([
    ['Agent が先', ['agent', 'trail']],
    ['Trail が先', ['trail', 'agent']],
  ])('両方の登録が済めば、以後どちらが起動しても settings.json は変わらない: %s', (_name, order) => {
    const setup = (who: string): boolean => (who === 'agent' ? setupAgent() : setupTrail());
    order.forEach(setup);
    const settled = fs.readFileSync(settingsPath(), 'utf-8');
    for (const who of ['agent', 'trail', 'trail', 'agent']) {
      setup(who);
      expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe(settled);
    }
  });

  test('利用者の設定と他のフックを残し、旧名の登録とスクリプトを消す', () => {
    const own: Entry = { hooks: [{ command: 'bash ~/own-stop.sh' }] };
    write({
      model: 'opus',
      hooks: {
        PreToolUse: [own],
        Stop: [own, { hooks: [{ command: path.join('~', '.claude', 'scripts', 'trail-token-budget.sh') }] }],
      },
    });
    fs.mkdirSync(path.dirname(scriptPath('x')), { recursive: true });
    fs.writeFileSync(scriptPath('trail-token-budget.sh'), '');

    expect(setupTrail()).toBe(true);
    const s = read();
    expect(s.model).toBe('opus');
    expect(s.hooks.PreToolUse).toEqual([own]);
    expect(s.hooks.Stop[0]).toEqual(own);
    expect(commands(s, 'Stop').some((c) => c.includes('trail-token-budget.sh'))).toBe(false);
    expect(fs.existsSync(scriptPath('trail-token-budget.sh'))).toBe(false);
  });

  test('settings.json が壊れている場合は何も変更しない', () => {
    fs.writeFileSync(settingsPath(), '{ broken');
    expect(setupTrail()).toBe(false);
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe('{ broken');
    expect(fs.existsSync(scriptPath('token-budget.sh'))).toBe(false);
  });

  test('設定ディレクトリが無ければ作らずに false を返す', () => {
    fs.rmSync(path.join(home, '.claude'), { recursive: true });
    expect(setupTrail()).toBe(false);
    expect(fs.existsSync(path.join(home, '.claude'))).toBe(false);
  });

  test('settings.json の書き込みに失敗しても元の内容が残る', () => {
    write({ model: 'opus' });
    const original = fs.readFileSync(settingsPath(), 'utf-8');
    const nodeFs = require('node:fs') as typeof import('node:fs');
    const realWrite = nodeFs.writeFileSync;
    // ディスク満杯を模す: settings.json（と一時ファイル）への書き込みだけ、途中まで書いて失敗させる
    const spy = jest.spyOn(nodeFs, 'writeFileSync').mockImplementation((file, data, options) => {
      if (!String(file).includes('settings.json')) return realWrite(file, data, options);
      realWrite(file, String(data).slice(0, 10));
      throw new Error('ENOSPC');
    });
    try {
      expect(() => setupTrail()).toThrow('ENOSPC');
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe(original);
    expect(fs.readdirSync(path.join(home, '.claude')).filter((f) => f.includes('.tmp.'))).toEqual([]);
  });

  const posixTest = process.platform === 'win32' ? test.skip : test;
  posixTest('シンボリックリンクとファイル権限を保って書き換える', () => {
    const real = path.join(home, 'dotfiles-settings.json');
    fs.writeFileSync(real, '{}');
    fs.chmodSync(real, 0o600);
    fs.symlinkSync(real, settingsPath());
    expect(setupTrail()).toBe(true);
    expect(fs.lstatSync(settingsPath()).isSymbolicLink()).toBe(true);
    expect(commands(JSON.parse(fs.readFileSync(real, 'utf-8')), 'Stop')).toHaveLength(TRAIL_STOP.length);
    expect(fs.statSync(real).mode & 0o777).toBe(0o600);
  });

  test('スクリプトを書けないときは登録せずに例外を投げる（実体の無いフックを残さない）', () => {
    fs.writeFileSync(path.join(home, '.claude', 'scripts'), 'not a directory');
    expect(() => setupTrail()).toThrow();
    expect(fs.existsSync(settingsPath())).toBe(false);
  });

  test('廃止した token-budget.sh は、旧版が残した登録とスクリプトを消し、利用者の同居フックは残す', () => {
    const own = { type: 'command', command: 'bash ~/own-stop.sh' };
    // 旧版の登録形（bash を前置しない）。保護領域リテラルを避けるため path.join で組み立てる。
    const retired = { type: 'command', command: path.join('~', '.claude', 'scripts', 'token-budget.sh'), timeout: 10 };
    write({ hooks: { Stop: [{ hooks: [retired] }, { hooks: [own, retired] }] } });
    fs.mkdirSync(path.dirname(scriptPath('x')), { recursive: true });
    fs.writeFileSync(scriptPath('token-budget.sh'), '#!/bin/bash\n');

    expect(setupTrail()).toBe(true);
    const s = read();
    expect(commands(s, 'Stop').some((c) => c.endsWith('token-budget.sh'))).toBe(false);
    expect(commands(s, 'Stop')).toContain('bash ~/own-stop.sh');
    expect(fs.existsSync(scriptPath('token-budget.sh'))).toBe(false);
  });

  test('Stop hook registers safe-point.sh and writes the script (Phase 5 S1)', () => {
    setupTrail();

    const settings = read();
    const stop = settings.hooks.Stop.find((e) => e.hooks?.[0]?.command?.includes('safe-point.sh'));
    expect(stop).toBeDefined();
    expect(stop?.hooks[0].command).toBe(bashCmd('safe-point.sh'));

    const script = readScript('safe-point.sh');
    expect(script).toContain('rev-parse HEAD');
    // detached HEAD は記録しない（ロールバック起点として不安定）
    expect(script).toContain('[ "$BRANCH" = "HEAD" ] && exit 0');
    // 主経路はスプール追記（at-least-once）。直接 POST はワークスペースが git の外にあるときだけ
    expect(script).toContain('stop-hook-spool.sh');
    expect(script).toContain('record_hook_event');
    expect(script).toContain("kind:'safe_point'");
    expect(script).toContain('/api/trail/safe-points');
    // 再実行で重複登録しない
    setupTrail();
    const again = read().hooks.Stop.filter((e) =>
      e.hooks?.[0]?.command?.includes('safe-point.sh'),
    );
    expect(again).toHaveLength(1);
  });

  test('Stop hook registers flight-review.sh and writes the script (Phase 6 S1)', () => {
    setupTrail();

    const settings = read();
    const stop = settings.hooks.Stop.find((e) => e.hooks?.[0]?.command?.includes('flight-review.sh'));
    expect(stop).toBeDefined();
    expect(stop?.hooks[0].command).toBe(bashCmd('flight-review.sh'));

    const script = readScript('flight-review.sh');
    // transcript の集計はサーバー側。フックは transcript_path を渡すだけの薄い配線
    expect(script).toContain('transcript_path');
    // session_id が取れない場合は記録しない
    expect(script).toContain('[ -z "$SESSION_ID" ] && exit 0');
    // 主経路はスプール追記（at-least-once）。直接 POST はワークスペースが git の外にあるときだけ
    expect(script).toContain('stop-hook-spool.sh');
    expect(script).toContain('record_hook_event');
    expect(script).toContain("kind:'flight_review'");
    expect(script).toContain('/api/trail/flight-reviews');
    // サーバ未起動でもセッション終了を妨げない（fail-open）
    expect(script.trimEnd().endsWith('exit 0')).toBe(true);
    // 再実行で重複登録しない
    setupTrail();
    const again = read().hooks.Stop.filter((e) =>
      e.hooks?.[0]?.command?.includes('flight-review.sh'),
    );
    expect(again).toHaveLength(1);
  });

  test('generated Stop hook scripts spool records without a running daemon (regression: silent data loss)', () => {
    setupTrail();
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
        execSync(`bash ${path.join(home, '.claude', 'scripts', name)}`, {
          input: stdinJson,
          cwd: repo,
          // ANYTIME_TRAIL_PORT=1 で縮退経路の curl が実デーモンへ届かないことも固定する
          env: { ...process.env, HOME: home, ANYTIME_TRAIL_PORT: '1' },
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

  test('trail-server-url.cjs finds the workspace of a worktree through git resolved to an absolute path', () => {
    setupTrail();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { execFileSync, execSync } = require('node:child_process') as typeof import('node:child_process');
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trail-url-wt-')));
    const repo = path.join(base, 'main');
    const wt = path.join(base, 'wt');
    try {
      fs.mkdirSync(path.join(repo, '.anytime', 'trail', 'db'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.anytime', 'trail', 'db', 'activity.db'), '');
      execSync(
        `git init -q && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init && git worktree add -q ${wt}`,
        { cwd: repo, shell: '/bin/bash' },
      );
      const lib = path.join(home, '.claude', 'scripts', 'lib', 'trail-server-url.cjs');
      const run = (env: NodeJS.ProcessEnv): string =>
        execFileSync(process.execPath, [lib, '--root', wt], { env: { ...process.env, ...env }, encoding: 'utf8' }).trim();

      expect(run({})).toBe(repo);
      // 相対パスの ANYTIME_GIT_PATH は使わない。git を引けなくても落ちずに候補なしとして扱う。
      expect(run({ ANYTIME_GIT_PATH: 'git' })).toBe('');
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  test('UserPromptSubmit hook registers user-feedback.sh and writes the script (Phase 6 S2)', () => {
    setupTrail();

    const settings = read();
    const entry = settings.hooks.UserPromptSubmit.find((e) =>
      e.hooks?.[0]?.command?.includes('user-feedback.sh'),
    );
    expect(entry).toBeDefined();
    expect(entry?.hooks[0].command).toBe(bashCmd('user-feedback.sh'));

    const script = readScript('user-feedback.sh');
    expect(script).toContain("kind:'user_feedback'");
    expect(script).toContain('record_hook_event');
    expect(script).toContain('/api/trail/user-feedback');
    // プレフィルタ該当時のみ記録する（非該当は LINE 空で exit 0）
    expect(script).toContain('ではなく');
    expect(script).toContain('[ -z "$LINE" ] && exit 0');
    // サーバ不達でもプロンプト送信を妨げない（fail-open）
    expect(script.trimEnd().endsWith('exit 0')).toBe(true);
    // 再実行で重複登録しない
    setupTrail();
    const again = read().hooks.UserPromptSubmit.filter((e) =>
      e.hooks?.[0]?.command?.includes('user-feedback.sh'),
    );
    expect(again).toHaveLength(1);
  });
});
