import { buildCodexLaunch, CODEX_ARG_MAX_BYTES, resolveWindowsExecutable } from '../codexLaunch';

const HANDOFF = '/ws/.anytime/agent/handoff/sid-uuid.md';
const WIN_HANDOFF = String.raw`C:\ws\.anytime\agent\handoff\sid-uuid.md`;
const WIN_CODEX = String.raw`C:\Users\me\AppData\Roaming\npm\codex.cmd`;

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
  it('Windows では cmd.exe 経由で絶対パスの codex を起動し、injection の本文をコマンドラインへ載せない', () => {
    const launch = buildCodexLaunch({
      platform: 'win32',
      injection: '本文 & calc.exe | "quoted" %PATH%',
      handoffPath: WIN_HANDOFF,
      windowsCodexPath: WIN_CODEX,
    });
    expect(launch?.shellPath).toBe('cmd.exe');
    expect(launch?.shellArgs).toBe(
      `/d /s /c ""${WIN_CODEX}" "Read the handoff document at ${WIN_HANDOFF} and continue the work it describes.""`,
    );
    expect(launch?.shellArgs).not.toContain('calc.exe');
  });

  // 名前だけを渡すと、cmd.exe は PATH より先に cwd（引き継ぎ元のリポジトリ）を探す。
  it('Windows で codex の絶対パスが無ければ、起動を組み立てない', () => {
    for (const windowsCodexPath of [undefined, null, '', 'codex', String.raw`.\codex.cmd`]) {
      expect(
        buildCodexLaunch({ platform: 'win32', injection: 'x', handoffPath: WIN_HANDOFF, windowsCodexPath }),
      ).toBeNull();
    }
  });

  it('Windows でパスに cmd.exe が解釈する文字があれば、起動を組み立てない', () => {
    for (const bad of ['C:\\a"b\\x', 'C:\\%TEMP%\\x', 'C:\\a&b\\x', 'C:\\a^b\\x', 'C:\\a!b\\x']) {
      expect(
        buildCodexLaunch({ platform: 'win32', injection: 'x', handoffPath: `${bad}.md`, windowsCodexPath: WIN_CODEX }),
      ).toBeNull();
      expect(
        buildCodexLaunch({ platform: 'win32', injection: 'x', handoffPath: WIN_HANDOFF, windowsCodexPath: `${bad}.cmd` }),
      ).toBeNull();
    }
  });
});

describe('resolveWindowsExecutable', () => {
  const files = new Set([String.raw`C:\tools\codex.CMD`, String.raw`C:\repo\codex.EXE`, String.raw`D:\bin\codex.EXE`]);
  const isFile = (candidate: string): boolean => files.has(candidate);

  it('PATH の順に、PATHEXT の拡張子で探す', () => {
    expect(
      resolveWindowsExecutable('codex', { pathEnv: String.raw`C:\none;C:\tools;D:\bin`, pathExt: '.EXE;.CMD', isFile }),
    ).toBe(String.raw`C:\tools\codex.CMD`);
  });

  it('PATHEXT が無ければ既定の拡張子で探す', () => {
    expect(resolveWindowsExecutable('codex', { pathEnv: String.raw`D:\bin`, pathExt: undefined, isFile })).toBe(
      String.raw`D:\bin\codex.EXE`,
    );
  });

  it('相対パスと空の要素は探さない（cwd の同名ファイルを拾わない）', () => {
    const seen: string[] = [];
    const result = resolveWindowsExecutable('codex', {
      pathEnv: String.raw`.;;repo;..\x;C:\none`,
      pathExt: '.EXE',
      isFile: (candidate) => {
        seen.push(candidate);
        return true;
      },
    });
    expect(result).toBe(String.raw`C:\none\codex.EXE`);
    expect(seen).toEqual([String.raw`C:\none\codex.EXE`]);
  });

  it('見つからなければ null', () => {
    expect(resolveWindowsExecutable('codex', { pathEnv: undefined, pathExt: undefined, isFile })).toBeNull();
    expect(resolveWindowsExecutable('codex', { pathEnv: String.raw`C:\none`, pathExt: '.EXE', isFile })).toBeNull();
  });
});
