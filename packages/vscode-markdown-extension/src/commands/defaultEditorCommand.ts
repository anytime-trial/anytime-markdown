import * as vscode from 'vscode';

import { hostLocale } from '../utils/hostLocale';
import { hostText } from '../utils/hostText';
import { MarkdownLogger } from '../utils/MarkdownLogger';
import { mergeEditorAssociations } from './editorAssociations';

const COMMAND_ID = 'anytime-markdown.setAsDefaultEditor';
const ASSOCIATIONS_SECTION = 'workbench';
const ASSOCIATIONS_KEY = 'editorAssociations';

/**
 * 利用者（グローバル）の設定 `workbench.editorAssociations` へ Markdown の関連付けを書き込む。
 *
 * 書き込むのは利用者がコマンドを実行したときだけで、起動時や通知からは呼ばない。
 * ワークスペースの設定は読まず、書かない（開いたフォルダが既定のエディタを変えないようにする）。
 */
async function writeDefaultEditorAssociation(viewType: string): Promise<void> {
  const locale = hostLocale();
  const config = vscode.workspace.getConfiguration(ASSOCIATIONS_SECTION);
  const merge = mergeEditorAssociations(config.inspect(ASSOCIATIONS_KEY)?.globalValue, viewType);

  if (merge.kind === 'unchanged') {
    void vscode.window.showInformationMessage(hostText(locale, 'defaultEditorAlready'));
    return;
  }
  if (merge.kind === 'unsupported') {
    const openSettings = hostText(locale, 'openSettings');
    const selection = await vscode.window.showWarningMessage(hostText(locale, 'defaultEditorUnsupported'), openSettings);
    if (selection === openSettings) {
      await vscode.commands.executeCommand('workbench.action.openSettingsJson');
    }
    return;
  }
  try {
    await config.update(ASSOCIATIONS_KEY, merge.value, vscode.ConfigurationTarget.Global);
    const replaced = Object.entries(merge.replaced).map(([pattern, editor]) => `"${pattern}": "${editor}"`);
    // 別のエディタを置き換えたときは、行を消しても元へ戻らない。置き換える前の値を知らせる。
    void vscode.window.showInformationMessage(
      replaced.length > 0
        ? hostText(locale, 'defaultEditorReplaced', replaced.join(', '))
        : hostText(locale, 'defaultEditorSet'),
    );
  } catch (err) {
    MarkdownLogger.error(`既定のエディタの設定に失敗: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    void vscode.window.showErrorMessage(
      hostText(locale, 'defaultEditorFailed', err instanceof Error ? err.message : String(err)),
    );
  }
}

/** コマンド「既定のエディタにする」を登録する。 */
export function registerSetAsDefaultEditorCommand(viewType: string): vscode.Disposable {
  return vscode.commands.registerCommand(COMMAND_ID, () => writeDefaultEditorAssociation(viewType));
}
