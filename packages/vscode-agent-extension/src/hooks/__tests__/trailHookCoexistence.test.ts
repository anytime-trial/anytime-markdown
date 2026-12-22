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

describe('Agent 拡張と Trail 拡張のフック登録の共存', () => {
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
  const read = (): Settings => JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
  const commands = (s: Settings, event: string): string[] =>
    (s.hooks[event] ?? []).flatMap((e) => e.hooks.map((h) => h.command));
  const setupAgent = (): boolean =>
    (require('../claudeHookSetup') as typeof import('../claudeHookSetup')).setupClaudeHooks();
  const setupTrail = (): boolean =>
    (require('@anytime-markdown/vscode-common') as typeof import('@anytime-markdown/vscode-common')).setupTrailHooks();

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
});
