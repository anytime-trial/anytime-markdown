import * as vscode from 'vscode';

import { reconcileMcpServerRegistration } from '../commands/mcpRegistrationCommand';
import { hostLocale } from '../utils/hostLocale';
import { MarkdownLogger } from '../utils/MarkdownLogger';
import { hostText } from '../utils/hostText';
import { installSkills } from './skillInstaller';

function workspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

/** 同梱した Claude Code スキルを .claude/skills/ へ配置する（manifest のバージョン差分で上書き）。 */
function deploySkills(extensionFsPath: string, force: boolean): 'installed' | 'noWorkspace' | 'failed' | 'upToDate' {
  const wsRoot = workspaceRoot();
  if (!wsRoot) {
    MarkdownLogger.info('スキル配置スキップ: ワークスペース未オープン');
    return 'noWorkspace';
  }
  let failed = false;
  const result = installSkills({
    extensionFsPath,
    workspaceFsPath: wsRoot,
    force,
    log: (level, message) => {
      if (level === 'error') {
        failed = true;
        MarkdownLogger.error(message);
      } else {
        MarkdownLogger.info(message);
      }
    },
  });
  if (result.removedOld.length > 0) {
    MarkdownLogger.info(`廃止スキルを削除しました: ${result.removedOld.join(', ')}`);
  }
  if (failed) {
    return 'failed';
  }
  if (result.installed.length > 0) {
    return 'installed';
  }
  return force ? 'failed' : 'upToDate';
}

/**
 * Claude Code 連携のためのワークスペースへの書き込み（`.mcp.json`・`.claude/skills/`）を、
 * 信頼済みのワークスペースに限って行う。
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
  const autoIntegrate = (): void => {
    const config = vscode.workspace.getConfiguration('anytimeMarkdown');
    if (config.get<boolean>('claudeIntegration.autoSetup') === false) {
      MarkdownLogger.info('Claude Code 連携スキップ: 自動配置が無効');
      return;
    }
    integrate();
  };

  if (vscode.workspace.isTrusted) {
    autoIntegrate();
  } else {
    MarkdownLogger.info('Claude Code 連携スキップ: ワークスペース未信頼（信頼付与後に実行）');
  }

  context.subscriptions.push(
    vscode.workspace.onDidGrantWorkspaceTrust(autoIntegrate),
    vscode.commands.registerCommand('anytime-markdown.reinstallSkills', () => {
      const locale = hostLocale();
      if (!vscode.workspace.isTrusted) {
        vscode.window.showWarningMessage(hostText(locale, 'skillsUntrusted'));
        return;
      }
      const result = deploySkills(extensionFsPath, true);
      if (result === 'installed') {
        vscode.window.showInformationMessage(hostText(locale, 'skillsInstalled'));
      } else {
        vscode.window.showWarningMessage(hostText(locale, result === 'noWorkspace' ? 'skillsNoWorkspace' : 'skillsFailed'));
      }
    }),
  );
}
