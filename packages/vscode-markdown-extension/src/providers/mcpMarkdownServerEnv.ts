/**
 * mcp-markdown サーバーの起動に渡す環境変数（vscode 非依存）。
 *
 * 起動コマンドは `process.execPath`。デスクトップ版ではこれが Electron 本体なので、
 * `ELECTRON_RUN_AS_NODE` が無いと Node としてではなくアプリとして起動し、stdio の接続が成立しない。
 * Remote / devcontainer では node そのものなので、指定があっても影響しない。
 */
export function buildMcpMarkdownServerEnv(workspacePath: string | undefined): Record<string, string> {
  const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1' };
  if (workspacePath) { env['ANYTIME_MARKDOWN_ROOT'] = workspacePath; }
  return env;
}
