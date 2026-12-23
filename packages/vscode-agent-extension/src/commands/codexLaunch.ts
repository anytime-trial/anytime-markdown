// codexLaunch.ts — 引き継ぎ先の codex を起動するターミナルの組み立て（純粋関数）。
import * as path from 'node:path';

/**
 * injection を argv にそのまま載せる上限（バイト）。Linux は 1 引数 128KB（MAX_ARG_STRLEN）で、
 * 超えるとターミナルの起動そのものが失敗する。余裕を持たせて 100KB とする。
 */
export const CODEX_ARG_MAX_BYTES = 100_000;

/** cmd.exe が二重引用符の内側でも解釈する文字（`%` 展開・`!` 遅延展開）と、引用を壊す文字。 */
const CMD_UNSAFE = /["%!^&|<>\r\n]/;

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';

export interface CodexLaunch {
  readonly shellPath: string;
  /** 文字列は Windows のコマンドライン形式（VS Code は Windows でのみ受け付ける）。 */
  readonly shellArgs: readonly string[] | string;
}

export interface CodexLaunchInput {
  readonly platform: NodeJS.Platform;
  readonly injection: string;
  /** injection を書き出した handoff doc の絶対パス。 */
  readonly handoffPath: string;
  /** Windows で起動する codex の絶対パス（resolveWindowsExecutable の結果）。Windows では必須。 */
  readonly windowsCodexPath?: string | null;
}

export interface WindowsExecutableLookup {
  /** PATH 環境変数の値。 */
  readonly pathEnv: string | undefined;
  /** PATHEXT 環境変数の値。 */
  readonly pathExt: string | undefined;
  readonly isFile: (candidate: string) => boolean;
}

/**
 * Windows の PATH から実行ファイルの絶対パスを引く。見つからなければ null。
 *
 * cmd.exe に名前だけを渡すと、PATH より先にカレントディレクトリを探す。引き継ぎ先のターミナルは
 * 引き継ぎ元のリポジトリを cwd にするため、そこに置かれた `codex.cmd` が実行されてしまう。
 * 同じ理由で、PATH の中の相対パス（`.` を含む）と空の要素も探さない。
 */
export function resolveWindowsExecutable(name: string, lookup: WindowsExecutableLookup): string | null {
  const exts = (lookup.pathExt || DEFAULT_PATHEXT).split(';').filter((ext) => ext.startsWith('.'));
  for (const dir of (lookup.pathEnv ?? '').split(';')) {
    if (!path.win32.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const candidate = path.win32.join(dir, name + ext);
      if (lookup.isFile(candidate)) return candidate;
    }
  }
  return null;
}

function readHandoffPrompt(handoffPath: string): string {
  return `Read the handoff document at ${handoffPath} and continue the work it describes.`;
}

/**
 * codex を新規セッションで起動するターミナルの設定を返す。安全に組み立てられないときは null
 * （呼び出し側は handoff doc のパスを渡す手動の引き継ぎへ縮退する）。
 *
 * - Linux / macOS: `codex` を直接起動し、injection を argv の 1 要素で渡す（シェルを経由しない）。
 * - Windows: npm 版の codex は `codex.cmd` で、VS Code はシェルの実体を `.com` / `.exe` でしか探さない。
 *   cmd.exe を経由するが、任意の本文を cmd.exe のコマンドラインへ載せると引用を破られるため、
 *   本文は渡さず handoff doc を読ませる。codex は絶対パスで指定する（cwd の同名ファイルを実行しない）。
 */
export function buildCodexLaunch(input: CodexLaunchInput): CodexLaunch | null {
  const prompt = readHandoffPrompt(input.handoffPath);
  if (input.platform === 'win32') {
    const codexPath = input.windowsCodexPath;
    if (!codexPath || !path.win32.isAbsolute(codexPath)) return null;
    if (CMD_UNSAFE.test(input.handoffPath) || CMD_UNSAFE.test(codexPath)) return null;
    // `/s /c` は外側の引用符 1 組だけを外し、残りを `"<codex>" "<prompt>"` として実行する。
    return { shellPath: 'cmd.exe', shellArgs: `/d /s /c ""${codexPath}" "${prompt}""` };
  }
  const fitsInArg = Buffer.byteLength(input.injection, 'utf8') < CODEX_ARG_MAX_BYTES;
  return { shellPath: 'codex', shellArgs: [fitsInArg ? input.injection : prompt] };
}
