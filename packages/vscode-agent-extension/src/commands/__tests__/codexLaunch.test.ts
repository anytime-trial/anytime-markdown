import { buildCodexLaunch, CODEX_ARG_MAX_BYTES } from '../codexLaunch';

const HANDOFF = '/ws/.anytime/agent/handoff/sid-uuid.md';

describe('buildCodexLaunch', () => {
  it('Linux / macOS では injection を argv の 1 要素として渡す（シェルを経由しない）', () => {
    const injection = '参照データ: `$(rm -rf /)` `; echo pwned`';
    expect(buildCodexLaunch({ platform: 'linux', injection, handoffPath: HANDOFF })).toEqual({
      shellPath: 'codex',
      shellArgs: [injection],
    });
  });

  // 1 引数の上限（Linux は 128KB）を超えると、ターミナルの起動そのものが失敗する。
  it('injection が 1 引数の上限を超えるなら、handoff doc を読ませる短い指示に切り替える', () => {
    const injection = 'あ'.repeat(CODEX_ARG_MAX_BYTES);
    const launch = buildCodexLaunch({ platform: 'linux', injection, handoffPath: HANDOFF });
    expect(launch?.shellPath).toBe('codex');
    expect(launch?.shellArgs).toHaveLength(1);
    expect(launch?.shellArgs[0]).toContain(HANDOFF);
    expect(Buffer.byteLength(String(launch?.shellArgs[0]))).toBeLessThan(1000);
  });

  // Windows の npm 版 codex は codex.cmd で、ターミナルの shellPath には指定できない。
  it('Windows では cmd.exe 経由で起動し、injection の本文をコマンドラインへ載せない', () => {
    const handoffPath = 'C:\\ws\\.anytime\\agent\\handoff\\sid-uuid.md';
    const launch = buildCodexLaunch({
      platform: 'win32',
      injection: '本文 & calc.exe | "quoted" %PATH%',
      handoffPath,
    });
    expect(launch?.shellPath).toBe('cmd.exe');
    expect(typeof launch?.shellArgs).toBe('string');
    expect(launch?.shellArgs).toContain(handoffPath);
    expect(launch?.shellArgs).not.toContain('calc.exe');
    expect(launch?.shellArgs).toMatch(/^\/d \/s \/c "codex "[^"%]+""$/);
  });

  it('Windows でパスに cmd.exe が解釈する文字があれば、起動を組み立てない', () => {
    for (const handoffPath of ['C:\\a"b\\x.md', 'C:\\%TEMP%\\x.md', 'C:\\a&b\\x.md', 'C:\\a^b\\x.md', 'C:\\a!b\\x.md']) {
      expect(buildCodexLaunch({ platform: 'win32', injection: 'x', handoffPath })).toBeNull();
    }
  });
});
