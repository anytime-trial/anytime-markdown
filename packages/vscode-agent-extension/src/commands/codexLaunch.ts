// codexLaunch.ts — 引き継ぎ先の codex を起動するターミナルの組み立て（純粋関数）。

/**
 * injection を argv にそのまま載せる上限（バイト）。Linux は 1 引数 128KB（MAX_ARG_STRLEN）で、
 * 超えるとターミナルの起動そのものが失敗する。余裕を持たせて 100KB とする。
 */
export const CODEX_ARG_MAX_BYTES = 100_000;

/** cmd.exe が二重引用符の内側でも解釈する文字（`%` 展開・`!` 遅延展開）と、引用を壊す文字。 */
const CMD_UNSAFE = /["%!^&|<>\r\n]/;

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
 *   本文は渡さず handoff doc を読ませる。
 */
export function buildCodexLaunch(input: CodexLaunchInput): CodexLaunch | null {
  const prompt = readHandoffPrompt(input.handoffPath);
  if (input.platform === 'win32') {
    if (CMD_UNSAFE.test(input.handoffPath)) return null;
    return { shellPath: 'cmd.exe', shellArgs: `/d /s /c "codex "${prompt}""` };
  }
  const fitsInArg = Buffer.byteLength(input.injection, 'utf8') < CODEX_ARG_MAX_BYTES;
  return { shellPath: 'codex', shellArgs: [fitsInArg ? input.injection : prompt] };
}
