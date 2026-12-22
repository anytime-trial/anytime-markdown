import * as vscode from 'vscode';

import { AgentLogger } from '../utils/AgentLogger';
import { reconcileDocCheckHook } from './docCheckHookSetup';

const SETTING = 'anytimeAgent.docCheckHook';
/** markdown 拡張が配っていたときの設定。無効にしていた利用者へ、移設を機に登録し直さないために読む。 */
const LEGACY_SETTING = 'anytimeMarkdown.claudeDocCheckHook';

/** 利用者が明示した値を優先し、無ければ旧設定に従う（どちらも無ければ有効）。 */
function isEnabled(): boolean {
  const config = vscode.workspace.getConfiguration();
  const own = config.inspect<boolean>(SETTING);
  return (
    own?.workspaceFolderValue ??
    own?.workspaceValue ??
    own?.globalValue ??
    config.get<boolean>(LEGACY_SETTING, true)
  );
}

/**
 * 編集した Markdown の点検を求める Stop フックを、ワークスペースの .claude/settings.local.json へ登録・削除する。
 * スクリプトは anytime-doc-authoring スキルに入っているため、スキルを配置した後に呼ぶ。
 */
export function registerDocCheckHook(context: vscode.ExtensionContext, workspaceRoot: string): void {
  const reconcile = (): void => {
    reconcileDocCheckHook({
      workspaceFsPath: workspaceRoot,
      enabled: isEnabled(),
      log: (level, message) => AgentLogger[level](message),
    });
  };
  reconcile();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(SETTING) || event.affectsConfiguration(LEGACY_SETTING)) reconcile();
    }),
  );
}
