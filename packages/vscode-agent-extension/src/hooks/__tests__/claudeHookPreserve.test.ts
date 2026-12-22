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

// 保護領域リテラルを避けるため path.join で組み立てる（claudeHookSetup.test.ts と同じ）。
const SCRIPTS = path.join('~', '.claude', 'scripts');
const cmd = (command: string): Handler => ({ type: 'command', command });
const managed = (name: string): Handler => cmd(`bash ${path.join(SCRIPTS, name)}`);

/** 拡張が登録する全フック: [イベント, スクリプト名, コマンド] */
const MANAGED: ReadonlyArray<[string, string, Handler]> = [
  ['PreToolUse', 'agent-status-report.mjs', cmd(`node ${path.join(SCRIPTS, 'agent-status-report.mjs')} gate`)],
  ['PostToolUse', 'agent-status-report.mjs', cmd(`node ${path.join(SCRIPTS, 'agent-status-report.mjs')} loop-check`)],
  ['SessionStart', 'agent-status-report.mjs', cmd(`node ${path.join(SCRIPTS, 'agent-status-report.mjs')} session-start`)],
  ['Stop', 'agent-status-report.mjs', cmd(`node ${path.join(SCRIPTS, 'agent-status-report.mjs')} judgment-log-check`)],
  ['PostToolUse', 'commit-tracker.sh', managed('commit-tracker.sh')],
  ['UserPromptSubmit', 'handoff-inject.sh', managed('handoff-inject.sh')],
  ['UserPromptSubmit', 'session-guard.sh', managed('session-guard.sh')],
  ['UserPromptSubmit', 'user-feedback.sh', managed('user-feedback.sh')],
  ['Stop', 'token-budget.sh', cmd(path.join(SCRIPTS, 'token-budget.sh'))],
  ['Stop', 'trail-token-budget.sh', managed('trail-token-budget.sh')],
  ['Stop', 'safe-point.sh', managed('safe-point.sh')],
  ['Stop', 'flight-review.sh', managed('flight-review.sh')],
];
const LEGACY_ECHO =
  String.raw`echo '{"editing":true,"file":"'$CLAUDE_FILE_PATH'","timestamp":'$(date +%s000)'}' > /tmp/claude-code-status.json`;
const LEGACY_JQ =
  String.raw`FP=$(jq -r '.tool_input.file_path // empty'); [ -n "$FP" ] && echo "{\"editing\":true,\"file\":\"$FP\",\"timestamp\":$(date +%s%3N)}" > /home/u/.vscode/claude-code-status.json`;
const RETIRED = new Set([
  'session-guard.sh',
  'trail-token-budget.sh',
  'token-budget.sh',
  'safe-point.sh',
  'flight-review.sh',
  'user-feedback.sh',
]);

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
    const agent = require('../claudeHookSetup') as typeof import('../claudeHookSetup');
    const trail = require('@anytime-markdown/vscode-common') as typeof import('@anytime-markdown/vscode-common');
    expect(agent.setupClaudeHooks()).toBe(true);
    expect(trail.removeTrailHooks()).toBe(true);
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
        cmd(`bash /backup${home}/.claude/scripts/${name}`),
        cmd(`bash ${path.join('/work', SCRIPTS, name)}`),
      ],
    };
    write({ [event]: [own] });
    setupBoth();
    expect(read()[event]).toContainEqual(own);
  });

  test.each(MANAGED)('%s: %s に利用者の処理をつなげたコマンドは残り、正規の登録も入る', (event, name, handler) => {
    const own: Entry = {
      hooks: [
        cmd(`${handler.command} && bash ~/own.sh`),
        cmd(`${handler.command}; bash ~/own.sh`),
        cmd(`${handler.command}\nown-task`),
        cmd(`~/own-wrapper.sh ${path.join(SCRIPTS, name)}`),
        cmd(`OWN_ENV=1 ${handler.command}`),
      ],
    };
    write({ [event]: [own] });
    setupBoth();
    expect(read()[event]).toContainEqual(own);
    expect(count(event, handler.command)).toBe(RETIRED.has(name) ? 0 : 1);
    const settled = raw();
    setupBoth();
    expect(raw()).toBe(settled);
  });

  test.each([
    ['$HOME', '$HOME/.claude/scripts/handoff-inject.sh'],
    ['${HOME}', '${HOME}/.claude/scripts/handoff-inject.sh'],
    ['引用符つき', '"$HOME"/.claude/scripts/handoff-inject.sh'],
    ['全体を引用', '"$HOME/.claude/scripts/handoff-inject.sh"'],
  ])('ホームの書き方が違っても自分の登録と見なし、二重にしない: %s', (_name, target) => {
    write({ UserPromptSubmit: [{ hooks: [cmd(`bash ${target}`)] }] });
    setupBoth();
    const commands = read().UserPromptSubmit.flatMap((e) => e.hooks.map((h) => h.command));
    expect(commands.filter((c) => c.includes('handoff-inject.sh'))).toEqual([managed('handoff-inject.sh').command]);
  });

  test('ホームの絶対パスで書かれた登録も二重にしない', () => {
    write({ UserPromptSubmit: [{ hooks: [cmd(`bash ${path.join(home, '.claude', 'scripts', 'handoff-inject.sh')}`)] }] });
    setupBoth();
    const commands = read().UserPromptSubmit.flatMap((e) => e.hooks.map((h) => h.command));
    expect(commands.filter((c) => c.includes('handoff-inject.sh'))).toEqual([managed('handoff-inject.sh').command]);
  });

  // 過去の版が実際に登録したコマンド（長い部分は省略）
  test.each([
    ['シェル echo', LEGACY_ECHO],
    ['シェル jq', LEGACY_JQ],
    ['node ファイル', `node -e "let d='';const i=JSON.parse(d),fs=require('fs'),f='/w/.vscode/claude-code-status.json',ts=1;"`],
    ['node セッション別', `node -e "let d='';const i=JSON.parse(d),fs=require('fs'),fb='/w/.vscode/claude-code-status',f=fb+'.json';"`],
    ['node POST', `node -e "let d='';const i=JSON.parse(d);fetch(url+'/api/agent-status/edit',{method:'POST'}).catch(()=>{})"`],
  ])('旧方式（%s）は消え、同居する利用者のフックは残る', (_name, legacy) => {
    const own = cmd('bash ~/own-hook.sh');
    write({ PreToolUse: [{ matcher: 'Edit', hooks: [cmd(legacy), own] }], PostToolUse: [{ hooks: [cmd(legacy)] }] });
    setupBoth();
    expect(read().PreToolUse[0]).toEqual({ matcher: 'Edit', hooks: [own] });
    expect(count('PreToolUse', legacy) + count('PostToolUse', legacy)).toBe(0);
  });

  test('旧方式と名前が似ているだけのフックには触れない', () => {
    const own: Entry = {
      hooks: [
        cmd(`bash ${path.join('~', '.claude', 'claude-code-statusline.sh')}`),
        cmd('node ~/my-claude-code-status-notify.js'),
        cmd('cat /tmp/claude-code-status.json'),
        cmd(`${LEGACY_ECHO}; bash ~/own.sh`),
        cmd(LEGACY_ECHO.replace(' > ', '; bash ~/own.sh > ')),
        cmd(LEGACY_JQ.replace('; [ -n', '; bash ~/own.sh; [ -n')),
        cmd('curl -s http://localhost:1/api/agent-status/edit'),
        cmd(`node -e "console.log('/tmp/claude-code-status.json')"`),
        cmd(`node -e "JSON.parse('1');f='/tmp/claude-code-status.json'" && bash -c "echo own"`),
      ],
    };
    write({ PreToolUse: [own], PostToolUse: [own] });
    setupBoth();
    expect(read().PreToolUse).toContainEqual(own);
    expect(read().PostToolUse).toContainEqual(own);
  });

  test('極端に長いコマンドでも照合に時間がかからない', () => {
    const own: Entry = {
      hooks: [
        cmd(`node -e "JSON.parse(${"/claude-code-status'".repeat(20_000)}`),
        cmd(`FP=$(editing${'> '.repeat(200_000)}`),
        cmd(`FP=$(editing> ${'/claude-code-status.json '.repeat(20_000)}`),
        cmd(`bash ${path.join(SCRIPTS, 'agent-status-report.mjs')}${' a'.repeat(200_000)} ;`),
      ],
    };
    write({ PreToolUse: [own] });
    const start = performance.now();
    setupBoth();
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(read().PreToolUse).toContainEqual(own);
  });

  test('hooks や command を持たないエントリがあっても落ちず、そのまま残す', () => {
    const odd = [{ matcher: 'Bash' }, { hooks: [] }, { hooks: [{ type: 'prompt', prompt: 'x' }] }];
    write({ Stop: odd, PreToolUse: odd });
    setupBoth();
    expect(read().Stop.slice(0, 3)).toEqual(odd);
    expect(read().PreToolUse.slice(0, 3)).toEqual(odd);
  });
});
