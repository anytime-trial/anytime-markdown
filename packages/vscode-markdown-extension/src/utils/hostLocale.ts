import * as vscode from 'vscode';
import { resolveLocale } from '@anytime-trial/vscode-common';

/** エディタと同じ規則（anytimeMarkdown.language → VS Code の表示言語）で、拡張ホストの通知の言語を決める。 */
export function hostLocale(): 'ja' | 'en' {
  const language = vscode.workspace.getConfiguration('anytimeMarkdown').get<string>('language', 'auto');
  return resolveLocale(language, vscode.env.language);
}
