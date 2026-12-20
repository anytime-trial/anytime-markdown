import * as vscode from 'vscode';

import { reconcileMcpServerRegistration } from '../commands/mcpRegistrationCommand';
import { MarkdownLogger } from '../utils/MarkdownLogger';
import { reconcileDocCheckHook } from './docCheckHookSetup';
import { installSkills } from './skillInstaller';

const log = (level: 'info' | 'error', message: string): void =>
  level === 'error' ? MarkdownLogger.error(message) : MarkdownLogger.info(message);

function workspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

/** 編集した Markdown の点検を求める Stop フックを .claude/settings.local.json へ登録・削除する。 */
function reconcileHook(wsRoot: string): void {
  reconcileDocCheckHook({
    workspaceFsPath: wsRoot,
    enabled: vscode.workspace.getConfiguration('anytimeMarkdown').get<boolean>('claudeDocCheckHook', true),
    log,
  });
}

/** 同梱した Claude Code スキルを .claude/skills/ へ配置する（manifest のバージョン差分で上書き）。 */
function deploySkills(extensionFsPath: string, force: boolean): void {
  const wsRoot = workspaceRoot();
  if (!wsRoot) {
    MarkdownLogger.info('スキル配置スキップ: ワークスペース未オープン');
    return;
  }
  const result = installSkills({ extensionFsPath, workspaceFsPath: wsRoot, force, log });
  if (result.removedOld.length > 0) {
    MarkdownLogger.info(`廃止スキルを削除しました: ${result.removedOld.join(', ')}`);
  }
  reconcileHook(wsRoot);
}

/**
 * Claude Code 連携のためのワークスペースへの書き込み（`.mcp.json`・`.claude/skills/`・
 * `.claude/settings.local.json`）を、信頼済みのワークスペースに限って行う。
 *
 * 未信頼のフォルダには一切書き込まない。`.claude` がシンボリックリンクなら書き込み先がフォルダの
 * 外になり、開いただけで利用者の別ファイルを上書きし得るため。信頼された時点で配置と登録を行う。
 */
export function registerWorkspaceIntegration(context: vscode.ExtensionContext, extensionDistPath: string): void {
  const extensionFsPath = context.extensionUri.fsPath;
  const integrate = (): void => {
    reconcileMcpServerRegistration(extensionDistPath);
    deploySkills(extensionFsPath, false);
  };

  if (vscode.workspace.isTrusted) {
    integrate();
  } else {
    MarkdownLogger.info('Claude Code 連携スキップ: ワークスペース未信頼（信頼付与後に実行）');
  }

  context.subscriptions.push(
    vscode.workspace.onDidGrantWorkspaceTrust(integrate),
    vscode.workspace.onDidChangeConfiguration((event) => {
      const wsRoot = workspaceRoot();
      if (wsRoot && vscode.workspace.isTrusted && event.affectsConfiguration('anytimeMarkdown.claudeDocCheckHook')) {
        reconcileHook(wsRoot);
      }
    }),
    vscode.commands.registerCommand('anytime-markdown.reinstallSkills', () => {
      if (!vscode.workspace.isTrusted) {
        vscode.window.showWarningMessage(
          'Anytime Markdown: ワークスペースが信頼されていないためスキルを配置できません。',
        );
        return;
      }
      deploySkills(extensionFsPath, true);
      vscode.window.showInformationMessage('Anytime Markdown: スキルを再配置しました（.claude/skills/）。');
    }),
  );
}
