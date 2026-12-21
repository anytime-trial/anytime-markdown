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

type Entry = { matcher?: string; hooks: Array<{ command: string }> };
type Settings = { hooks: Record<string, Entry[]> };

describe('memoryHookSetup', () => {
  let home: string;
  let bundlePath: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-hook-home-'));
    fs.mkdirSync(path.join(home, '.claude'));
    bundlePath = path.join(home, 'bundle.js');
    fs.writeFileSync(bundlePath, '// bundle');
    process.env.HOME = home;
    jest.resetModules();
  });
  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const settingsPath = (): string => path.join(home, '.claude', 'settings.json');
  const scriptPath = (): string => path.join(home, '.claude', 'scripts', 'memory-hook.cjs');
  const read = (): Settings => JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
  const load = (): typeof import('../claude/memoryHookSetup') => require('../claude/memoryHookSetup');
  const commands = (event: string): string[] =>
    (read().hooks[event] ?? []).flatMap((e) => e.hooks.map((h) => h.command));
  const ownHook = { hooks: [{ type: 'command', command: 'bash ~/own.sh' }] };

  test('4 つのイベントへ登録し、スクリプトを配置する', () => {
    expect(load().setupMemoryHooks({ bundlePath, flushThresholdTokens: 240_000 })).toBe(true);
    expect(Object.keys(read().hooks).sort()).toEqual(['PreCompact', 'PreToolUse', 'SessionStart', 'Stop']);
    expect(commands('Stop')[0]).toMatch(/memory-hook\.cjs stop 240000$/);
    expect(fs.readFileSync(scriptPath(), 'utf-8')).toBe('// bundle');
  });

  test.each([100_000, -5, 1.5, Number.NaN])('閾値 %p へ変えて登録し直しても 1 本のまま', (next) => {
    fs.writeFileSync(settingsPath(), JSON.stringify({ hooks: { Stop: [ownHook] } }));
    const { setupMemoryHooks } = load();
    setupMemoryHooks({ bundlePath, flushThresholdTokens: 240_000 });
    setupMemoryHooks({ bundlePath, flushThresholdTokens: next });
    setupMemoryHooks({ bundlePath, flushThresholdTokens: next });
    expect(commands('Stop')).toHaveLength(2);
    expect(commands('Stop')[0]).toBe('bash ~/own.sh');
  });

  test('外すと、利用者のフックだけが残る', () => {
    fs.writeFileSync(settingsPath(), JSON.stringify({ hooks: { Stop: [ownHook] } }));
    const { setupMemoryHooks, removeMemoryHooks } = load();
    setupMemoryHooks({ bundlePath, flushThresholdTokens: 1 });
    expect(removeMemoryHooks()).toBe(true);
    expect(read().hooks).toEqual({ Stop: [ownHook], PreToolUse: [], PreCompact: [], SessionStart: [] });
    expect(fs.existsSync(scriptPath())).toBe(false);
  });

  test('バンドルが無ければ例外を投げ、登録しない', () => {
    const options = { bundlePath: path.join(home, 'missing.js'), flushThresholdTokens: 1 };
    expect(() => load().setupMemoryHooks(options)).toThrow();
    expect(fs.existsSync(settingsPath())).toBe(false);
  });

  test('settings.json が壊れていれば何も変えない', () => {
    fs.writeFileSync(settingsPath(), '{broken');
    expect(load().setupMemoryHooks({ bundlePath, flushThresholdTokens: 1 })).toBe(false);
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe('{broken');
    expect(fs.existsSync(scriptPath())).toBe(false);
  });

  test('Agent 拡張と Trail 拡張のフックと共存する', () => {
    const { setupClaudeHooks } = require('../claude/claudeHookSetup') as typeof import('../claude/claudeHookSetup');
    const { setupTrailHooks } = require('../claude/trailHookSetup') as typeof import('../claude/trailHookSetup');
    const startAll = (): void => {
      setupTrailHooks();
      setupClaudeHooks();
      load().setupMemoryHooks({ bundlePath, flushThresholdTokens: 240_000 });
    };
    startAll();
    const count = (): number => Object.keys(read().hooks).flatMap(commands).length;
    const first = count();
    startAll();
    expect(count()).toBe(first);
    // Trail の safe-point / flight-review、Agent の判断ログ確認、記憶フック。token-budget.sh は登録しない
    expect(commands('Stop')).toEqual([
      'bash ~/.claude/scripts/safe-point.sh',
      'bash ~/.claude/scripts/flight-review.sh',
      'node ~/.claude/scripts/agent-status-report.mjs judgment-log-check',
      'node ~/.claude/scripts/memory-hook.cjs stop 240000',
    ]);
  });
});
