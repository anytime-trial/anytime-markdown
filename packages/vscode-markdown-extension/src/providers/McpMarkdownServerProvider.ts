import * as path from 'node:path';

import * as vscode from 'vscode';

import { buildMcpMarkdownServerEnv } from './mcpMarkdownServerEnv';

/**
 * VS Code ネイティブの MCP 探索 (`vscode.lm.registerMcpServerDefinitionProvider`)
 * に対し、拡張へ同梱した mcp-markdown サーバー (`dist/mcp-markdown-server.js`) の
 * 起動定義を提供する。
 *
 * mcp-markdown はファイル読み書きの基準ディレクトリ (rootDir) を環境変数
 * `ANYTIME_MARKDOWN_ROOT` から取得するため、ワークスペースルートを渡す。
 */
export class McpMarkdownServerProvider
  implements vscode.McpServerDefinitionProvider, vscode.Disposable
{
  private readonly _changeEmitter = new vscode.EventEmitter<void>();
  public readonly onDidChangeMcpServerDefinitions = this._changeEmitter.event;
  private readonly _foldersWatcher: vscode.Disposable;

  constructor(private readonly extensionDistPath: string) {
    // ワークスペースフォルダが変わったら rootDir env を更新するため再評価を促す。
    this._foldersWatcher = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      this._changeEmitter.fire();
    });
  }

  provideMcpServerDefinitions(_token: vscode.CancellationToken): vscode.McpServerDefinition[] {
    const serverScriptPath = path.join(this.extensionDistPath, 'mcp-markdown-server.js');
    const env = buildMcpMarkdownServerEnv(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
    const definition = new vscode.McpStdioServerDefinition(
      'mcp-markdown',
      process.execPath,
      [serverScriptPath],
      env,
      '2.0.0',
    );
    return [definition];
  }

  dispose(): void {
    this._foldersWatcher.dispose();
    this._changeEmitter.dispose();
  }
}
