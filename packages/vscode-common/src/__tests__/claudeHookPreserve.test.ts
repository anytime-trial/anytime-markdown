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

type Handler = { type: string; command: string; timeout?: number };
type Entry = { matcher?: string; hooks: Handler[] };
type Hooks = Record<string, Entry[]>;

const SCRIPTS = path.join('~', '.claude', 'scripts');
const cmd = (command: string): Handler => ({ type: 'command', command });
const managed = (name: string): Handler => cmd(`bash ${path.join(SCRIPTS, name)}`);

/** 拡張が登録する全フック: [イベント, スクリプト名, コマンド] */
const MANAGED: ReadonlyArray<[string, string, Handler]> = [
  ['PreToolUse', 'agent-status-report.mjs', cmd(`node ${path.join(SCRIPTS, 'agent-status-report.mjs')} gate`)],
  ['PostToolUse', 'agent-status-report.mjs', cmd(`node ${path.join(SCRIPTS, 'agent-status-report.mjs')} loop-check`)],
  ['SessionStart', 'agent-status-report.mjs', cmd(`node ${path.join(SCRIPTS, 'agent-status-report.mjs')} session-start`)],
  ['PostToolUse', 'commit-tracker.sh', managed('commit-tracker.sh')],
  ['UserPromptSubmit', 'handoff-inject.sh', managed('handoff-inject.sh')],
  ['UserPromptSubmit', 'session-guard.sh', managed('session-guard.sh')],
  ['UserPromptSubmit', 'user-feedback.sh', managed('user-feedback.sh')],
  ['Stop', 'token-budget.sh', cmd(path.join(SCRIPTS, 'token-budget.sh'))],
  ['Stop', 'trail-token-budget.sh', managed('trail-token-budget.sh')],
  ['Stop', 'safe-point.sh', managed('safe-point.sh')],
  ['Stop', 'flight-review.sh', managed('flight-review.sh')],
];
const RETIRED = new Set(['session-guard.sh', 'trail-token-budget.sh']);

describe('利用者が書いたフックを残す', () => {
  let home: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-preserve-home-'));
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
  const raw = (): string => fs.readFileSync(settingsPath(), 'utf-8');
  const write = (hooks: unknown): void => fs.writeFileSync(settingsPath(), JSON.stringify({ hooks }));
  const read = (): Hooks => JSON.parse(raw()).hooks;
  const setupBoth = (): void => {
    const agent = require('../claude/claudeHookSetup') as typeof import('../claude/claudeHookSetup');
    const trail = require('../claude/trailHookSetup') as typeof import('../claude/trailHookSetup');
    expect(agent.setupClaudeHooks()).toBe(true);
    expect(trail.setupTrailHooks(19841)).toBe(true);
  };
  const count = (event: string, command: string): number =>
    read()[event].flatMap((e) => e.hooks).filter((h) => h.command === command).length;

  test.each(MANAGED)('%s: %s と同じエントリに足したフックは matcher ごと残る', (event, name, handler) => {
    const own = { ...cmd('bash ~/own-hook.sh'), timeout: 7 };
    write({ [event]: [{ matcher: 'Read', hooks: [own, handler] }] });

    setupBoth();
    expect(read()[event]).toContainEqual({ matcher: 'Read', hooks: [own] });
    expect(count(event, handler.command)).toBe(RETIRED.has(name) ? 0 : 1);

    // 2 回目以降の起動では書き換わらない
    const settled = raw();
    setupBoth();
    expect(raw()).toBe(settled);
  });

  test.each(MANAGED)('%s: %s と名前や場所が似ているだけのフックには触れない', (event, name) => {
    const own: Entry = {
      hooks: [
        managed(`my-${name}`),
        managed(`${name}.bak`),
        cmd(`bash ~/own/${name}`),
        cmd(`bash /work/project/.claude/scripts/${name}`),
      ],
    };
    write({ [event]: [own] });
    setupBoth();
    expect(read()[event]).toContainEqual(own);
  });

  test.each([
    ['$HOME', '$HOME/.claude/scripts/safe-point.sh'],
    ['${HOME}', '${HOME}/.claude/scripts/safe-point.sh'],
    ['引用符つき', '"$HOME"/.claude/scripts/safe-point.sh'],
    ['全体を引用', '"$HOME/.claude/scripts/safe-point.sh"'],
  ])('ホームの書き方が違っても自分の登録と見なし、二重にしない: %s', (_name, target) => {
    write({ Stop: [{ hooks: [cmd(`bash ${target}`)] }] });
    setupBoth();
    const commands = read().Stop.flatMap((e) => e.hooks.map((h) => h.command));
    expect(commands.filter((c) => c.includes('safe-point.sh'))).toEqual([managed('safe-point.sh').command]);
  });

  test('ホームの絶対パスで書かれた登録も二重にしない', () => {
    write({ Stop: [{ hooks: [cmd(`bash ${path.join(home, '.claude', 'scripts', 'safe-point.sh')}`)] }] });
    setupBoth();
    const commands = read().Stop.flatMap((e) => e.hooks.map((h) => h.command));
    expect(commands.filter((c) => c.includes('safe-point.sh'))).toEqual([managed('safe-point.sh').command]);
  });

  test('旧方式のインラインフックと同居していても、利用者のフックは残る', () => {
    const own = cmd('bash ~/own-hook.sh');
    write({
      PreToolUse: [
        { matcher: 'Edit', hooks: [cmd("node -e \"fetch(url+'/api/agent-status/edit')\""), own] },
        { matcher: 'Write', hooks: [own, cmd('echo x > /tmp/claude-code-status.json')] },
      ],
    });
    setupBoth();
    expect(read().PreToolUse.slice(0, 2)).toEqual([
      { matcher: 'Edit', hooks: [own] },
      { matcher: 'Write', hooks: [own] },
    ]);
    expect(raw()).not.toMatch(/claude-code-status|agent-status\/edit/);
  });

  test('hooks や command を持たないエントリがあっても落ちず、そのまま残す', () => {
    const odd = [{ matcher: 'Bash' }, { hooks: [] }, { hooks: [{ type: 'prompt', prompt: 'x' }] }];
    write({ Stop: odd, PreToolUse: odd });
    setupBoth();
    expect(read().Stop.slice(0, 3)).toEqual(odd);
    expect(read().PreToolUse.slice(0, 3)).toEqual(odd);
  });
});
