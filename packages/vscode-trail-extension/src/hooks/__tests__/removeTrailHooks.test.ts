import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// 本番ホームへ書き込まないよう homedir を差し替える（モジュールの読み込み時に決まるため、テストごとに読み直す）。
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

const RETIRED = [
  ['Stop', 'trail-token-budget.sh'],
  ['Stop', 'token-budget.sh'],
  ['Stop', 'safe-point.sh'],
  ['Stop', 'flight-review.sh'],
  ['UserPromptSubmit', 'user-feedback.sh'],
] as const;
const RETIRED_LIBS = ['lib/stop-hook-spool.sh', 'lib/post-to-trail.sh', 'lib/trail-server-url.cjs'];

describe('removeTrailHooks', () => {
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
  const bashCmd = (name: string): string => `bash ${path.join('~', '.claude', 'scripts', name)}`;
  const cleanup = (onKept?: (script: string) => void): boolean =>
    (require('../removeTrailHooks') as typeof import('../removeTrailHooks')).removeTrailHooks(onKept);
  const placeScripts = (names: readonly string[]): void => {
    fs.mkdirSync(path.join(home, '.claude', 'scripts', 'lib'), { recursive: true });
    for (const name of names) fs.writeFileSync(scriptPath(name), '');
  };

  test('旧版が登録したフックとスクリプトを外し、利用者の設定・同居フック・他の部品は残す', () => {
    const own = { type: 'command', command: 'bash ~/own.sh' };
    const hooks: Record<string, unknown[]> = {
      PreToolUse: [{ hooks: [own] }],
      Stop: [{ hooks: [own] }],
      UserPromptSubmit: [{ hooks: [own] }],
    };
    for (const [event, script] of RETIRED) {
      hooks[event].push({ hooks: [{ type: 'command', command: bashCmd(script), timeout: 10 }, own] });
    }
    write({ model: 'opus', hooks });
    placeScripts([...RETIRED.map(([, script]) => script), ...RETIRED_LIBS, 'lib/agent-home.sh', 'own.sh']);

    expect(cleanup()).toBe(true);
    const s = read();
    expect(s.model).toBe('opus');
    expect(commands(s, 'PreToolUse')).toEqual([own.command]);
    expect(commands(s, 'Stop')).toEqual(Array(5).fill(own.command));
    expect(commands(s, 'UserPromptSubmit')).toEqual(Array(2).fill(own.command));
    for (const name of [...RETIRED.map(([, script]) => script), ...RETIRED_LIBS]) {
      expect(fs.existsSync(scriptPath(name))).toBe(false);
    }
    expect(fs.existsSync(scriptPath('lib/agent-home.sh'))).toBe(true);
    expect(fs.existsSync(scriptPath('own.sh'))).toBe(true);
  });

  test.each([
    ['後ろへつなげた', 'bash ~/.claude/scripts/safe-point.sh && bash ~/.claude/scripts/own.sh'], // test-safety-allow: フックのコマンド文字列。HOME は一時ディレクトリへ差し替え済みで、実パスへは書き込まない
    ['改行でつなげた', 'bash ~/own.sh\nbash "$HOME/.claude/scripts/safe-point.sh"'],
  ])('利用者が%s登録は残し、参照先のスクリプトと部品も消さずに知らせる', (_name, command) => {
    write({ hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } });
    placeScripts(['safe-point.sh', 'flight-review.sh', ...RETIRED_LIBS]);
    const kept: string[] = [];
    expect(cleanup((script) => kept.push(script))).toBe(true);
    expect(commands(read(), 'Stop')).toEqual([command]);
    expect(kept).toEqual(['safe-point.sh']);
    for (const name of ['safe-point.sh', ...RETIRED_LIBS]) expect(fs.existsSync(scriptPath(name))).toBe(true);
    expect(fs.existsSync(scriptPath('flight-review.sh'))).toBe(false);
  });

  test('名前が似ているだけの利用者フックは、廃止したスクリプトの参照とみなさない', () => {
    write({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'bash ~/my-safe-point.sh' }] }] } });
    placeScripts(['safe-point.sh', ...RETIRED_LIBS]);
    expect(cleanup()).toBe(true);
    for (const name of ['safe-point.sh', ...RETIRED_LIBS]) expect(fs.existsSync(scriptPath(name))).toBe(false);
  });

  test.each(RETIRED)('%s: %s と名前や場所が似ているだけのフックには触れない', (event, name) => {
    const own = [`my-${name}`, `${name}.bak`].map(bashCmd).concat(
      `bash ~/own/${name}`,
      `bash /work/project/.claude/scripts/${name}`,
      `bash /backup${home}/.claude/scripts/${name}`,
      `bash ${path.join('/work', '~', '.claude', 'scripts', name)}`,
    );
    write({ hooks: { [event]: [{ hooks: own.map((command) => ({ type: 'command', command })) }] } });
    expect(cleanup()).toBe(true);
    expect(commands(read(), event)).toEqual(own);
  });

  test.each(RETIRED)('%s: %s に利用者の処理をつなげたコマンドは残す', (event, name) => {
    const own = [
      `${bashCmd(name)} && bash ~/own.sh`,
      `${bashCmd(name)}; bash ~/own.sh`,
      `${bashCmd(name)}\nown-task`,
      `~/own-wrapper.sh ${path.join('~', '.claude', 'scripts', name)}`,
      `OWN_ENV=1 ${bashCmd(name)}`,
    ];
    write({ hooks: { [event]: [{ hooks: [bashCmd(name), ...own].map((command) => ({ type: 'command', command })) }] } });
    expect(cleanup()).toBe(true);
    expect(commands(read(), event)).toEqual(own);
  });

  test.each(RETIRED)('%s: %s を外すとき、同じエントリのフックは matcher ごと残し、次の起動では書き換えない', (event, name) => {
    const own = { type: 'command', command: 'bash ~/own-hook.sh', timeout: 7 };
    write({ hooks: { [event]: [{ matcher: 'Read', hooks: [own, { type: 'command', command: bashCmd(name) }] }] } });
    expect(cleanup()).toBe(true);
    expect(read().hooks[event]).toEqual([{ matcher: 'Read', hooks: [own] }]);
    const settled = fs.readFileSync(settingsPath(), 'utf-8');
    expect(cleanup()).toBe(true);
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe(settled);
  });

  test.each([
    ['シェルなし', '~/.claude/scripts/safe-point.sh'], // test-safety-allow: フックのコマンド文字列。HOME は一時ディレクトリへ差し替え済みで、実パスへは書き込まない
    ['$HOME', 'bash $HOME/.claude/scripts/safe-point.sh'],
    ['${HOME}', 'bash ${HOME}/.claude/scripts/safe-point.sh'],
    ['引用符つき', 'bash "$HOME"/.claude/scripts/safe-point.sh'],
    ['全体を引用', 'bash "$HOME/.claude/scripts/safe-point.sh"'],
    ['環境変数つき', `TRAIL_HOME='/w/.anytime/trail' bash ~/.claude/scripts/safe-point.sh`], // test-safety-allow: フックのコマンド文字列。HOME は一時ディレクトリへ差し替え済みで、実パスへは書き込まない
    ['絶対パス', () => `bash ${path.join(home, '.claude', 'scripts', 'safe-point.sh')}`],
  ])('ホームの書き方や前置きが違う旧版の登録も外す: %s', (_name, command) => {
    const value = typeof command === 'string' ? command : command();
    write({ hooks: { Stop: [{ hooks: [{ type: 'command', command: value }] }] } });
    expect(cleanup()).toBe(true);
    expect(read().hooks.Stop).toEqual([]);
  });

  test('極端に長いコマンドでも照合に時間がかからない', () => {
    const own = [
      `${bashCmd('safe-point.sh')}${' a'.repeat(200_000)} ;`,
      `TRAIL_HOME='${'x '.repeat(200_000)}`,
      '/safe-point.sh.bak '.repeat(20_000),
    ];
    write({ hooks: { Stop: [{ hooks: own.map((command) => ({ type: 'command', command })) }] } });
    const start = performance.now();
    expect(cleanup()).toBe(true);
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(commands(read(), 'Stop')).toEqual(own);
  });

  test('hooks や command を持たないエントリがあっても落ちず、そのまま残す', () => {
    const odd = [{ matcher: 'Bash' }, { hooks: [] }, { hooks: [{ type: 'prompt', prompt: 'x' }] }];
    write({ hooks: { Stop: odd } });
    expect(cleanup()).toBe(true);
    expect(read().hooks.Stop).toEqual(odd);
  });

  test('外すものが無ければ settings.json を書き換えない（整形も保つ）', () => {
    const original = '{"model":"opus",   "hooks":{"Stop":[]}}\n';
    fs.writeFileSync(settingsPath(), original);
    expect(cleanup()).toBe(true);
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe(original);
  });

  test('settings.json が無ければ作らない', () => {
    expect(cleanup()).toBe(true);
    expect(fs.existsSync(settingsPath())).toBe(false);
  });

  test('settings.json が壊れている場合は何も変更しない', () => {
    fs.writeFileSync(settingsPath(), '{ broken');
    placeScripts(['safe-point.sh']);
    expect(cleanup()).toBe(false);
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe('{ broken');
    // 登録を外せていないので、スクリプトも消さない
    expect(fs.existsSync(scriptPath('safe-point.sh'))).toBe(true);
  });

  test('設定ディレクトリが無ければ作らずに false を返す', () => {
    fs.rmSync(path.join(home, '.claude'), { recursive: true });
    expect(cleanup()).toBe(false);
    expect(fs.existsSync(path.join(home, '.claude'))).toBe(false);
  });

  test('settings.json の書き込みに失敗したら元の内容とスクリプトを残す', () => {
    write({ hooks: { Stop: [{ hooks: [{ type: 'command', command: bashCmd('safe-point.sh') }] }] } });
    placeScripts(['safe-point.sh']);
    const original = fs.readFileSync(settingsPath(), 'utf-8');
    const nodeFs = require('node:fs') as typeof import('node:fs');
    const realWrite = nodeFs.writeFileSync;
    const spy = jest.spyOn(nodeFs, 'writeFileSync').mockImplementation((file, data, options) => {
      if (!String(file).includes('settings.json')) return realWrite(file, data, options);
      realWrite(file, String(data).slice(0, 10));
      throw new Error('ENOSPC');
    });
    try {
      expect(() => cleanup()).toThrow('ENOSPC');
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(settingsPath(), 'utf-8')).toBe(original);
    expect(fs.existsSync(scriptPath('safe-point.sh'))).toBe(true);
    expect(fs.readdirSync(path.join(home, '.claude')).filter((f) => f.includes('.tmp.'))).toEqual([]);
  });

  const posixTest = process.platform === 'win32' ? test.skip : test;
  posixTest('シンボリックリンクとファイル権限を保って書き換える', () => {
    const real = path.join(home, 'dotfiles-settings.json');
    fs.writeFileSync(real, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: bashCmd('safe-point.sh') }] }] } }));
    fs.chmodSync(real, 0o600);
    fs.symlinkSync(real, settingsPath());
    expect(cleanup()).toBe(true);
    expect(fs.lstatSync(settingsPath()).isSymbolicLink()).toBe(true);
    expect(commands(JSON.parse(fs.readFileSync(real, 'utf-8')), 'Stop')).toEqual([]);
    expect(fs.statSync(real).mode & 0o777).toBe(0o600);
  });
});
