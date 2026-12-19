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

const TRAIL_STOP = ['token-budget.sh', 'safe-point.sh', 'flight-review.sh'];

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
  const setupTrail = (port = 19841): boolean =>
    (require('../claude/trailHookSetup') as typeof import('../claude/trailHookSetup')).setupTrailHooks(port);
  const setupAgent = (): boolean =>
    (require('../claude/claudeHookSetup') as typeof import('../claude/claudeHookSetup')).setupClaudeHooks();

  test('Trail 専用の 4 本だけを登録し、スクリプトと spool ライブラリを配置する', () => {
    expect(setupTrail(23456)).toBe(true);
    const s = read();
    expect(Object.keys(s.hooks).sort()).toEqual(['Stop', 'UserPromptSubmit']);
    expect(commands(s, 'Stop').map((c) => path.basename(c))).toEqual(TRAIL_STOP);
    expect(commands(s, 'UserPromptSubmit').map((c) => path.basename(c))).toEqual(['user-feedback.sh']);
    for (const name of [...TRAIL_STOP, 'user-feedback.sh']) {
      expect(fs.readFileSync(scriptPath(name), 'utf-8')).toContain('ANYTIME_TRAIL_PORT:-23456');
    }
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

  test('どちらの順で登録しても内容は同じ（起動順で settings.json が書き換わり続けない）', () => {
    setupAgent();
    const afterAgent = fs.readFileSync(settingsPath(), 'utf-8');
    setupTrail();
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe(afterAgent);
  });

  test('利用者の設定と他のフックを残し、旧名の登録とスクリプトを消す', () => {
    const own: Entry = { hooks: [{ command: 'bash ~/own-stop.sh' }] };
    write({
      model: 'opus',
      hooks: {
        PreToolUse: [own],
        Stop: [own, { hooks: [{ command: '~/.claude/scripts/trail-token-budget.sh' }] }],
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

  test('~/.claude が無ければ作らずに false を返す', () => {
    fs.rmSync(path.join(home, '.claude'), { recursive: true });
    expect(setupTrail()).toBe(false);
    expect(fs.existsSync(path.join(home, '.claude'))).toBe(false);
  });

  test('スクリプトを書けないときは登録せずに例外を投げる（実体の無いフックを残さない）', () => {
    fs.writeFileSync(path.join(home, '.claude', 'scripts'), 'not a directory');
    expect(() => setupTrail()).toThrow();
    expect(fs.existsSync(settingsPath())).toBe(false);
  });
});
