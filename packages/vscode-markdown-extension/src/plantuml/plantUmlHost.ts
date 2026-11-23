/**
 * PlantUML ローカル描画の vscode 依存部分: 設定の読み取り、jar 選択コマンド、webview 要求の処理。
 * 実行ロジックは vscode 非依存の plantUmlLocalRenderer.ts に置く。
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { resolveLocale } from '@anytime-markdown/vscode-common';

import { MarkdownLogger } from '../utils/MarkdownLogger';
import {
  formatPlantUmlRenderError,
  PlantUmlLocalRenderer,
  type PlantUmlRendererMode,
  PlantUmlRenderError,
  resolvePlantUmlRendererMode,
} from './plantUmlLocalRenderer';

const SECTION = 'anytimeMarkdown.plantuml';
export const SELECT_PLANTUML_JAR_COMMAND = 'anytime-markdown.selectPlantUmlJar';
/** webview から受け取るソースの上限。通常の図は数 KB で、これを超えるのは異常入力とみなす。 */
const MAX_SOURCE_LENGTH = 1024 * 1024;

const UI_TEXT = {
  ja: {
    openSettings: '設定を開く',
    selectJar: 'plantuml.jar を選択',
    disabled: 'PlantUML のローカル描画は無効です',
    untrusted: 'このワークスペースを信頼するまで、PlantUML のローカル描画は無効です。',
  },
  en: {
    openSettings: 'Open Settings',
    selectJar: 'Select plantuml.jar',
    disabled: 'PlantUML local rendering is disabled',
    untrusted: 'PlantUML local rendering is disabled until this workspace is trusted.',
  },
} as const;

/** エディタと同じ規則（anytimeMarkdown.language → VS Code の表示言語）で通知の言語を決める。 */
function hostLocale(): 'ja' | 'en' {
  const lang = vscode.workspace.getConfiguration('anytimeMarkdown').get<string>('language', 'auto');
  return resolveLocale(lang, vscode.env.language);
}

export interface PlantUmlHostConfig {
  readonly mode: PlantUmlRendererMode;
  readonly jarPath: string;
  readonly javaPath: string;
}

export function readPlantUmlConfig(): PlantUmlHostConfig {
  const config = vscode.workspace.getConfiguration(SECTION);
  return {
    mode: resolvePlantUmlRendererMode(config.get<string>('renderer'), vscode.workspace.isTrusted),
    jarPath: config.get<string>('jarPath', ''),
    javaPath: config.get<string>('javaPath', 'java'),
  };
}

/** webview の setSettings に載せる値。revision は jar / java の指定が変わったことを webview に伝える。 */
export function plantUmlWebviewSettings(): { plantumlRenderer: PlantUmlRendererMode; plantumlRendererRevision: string } {
  const { mode, jarPath, javaPath } = readPlantUmlConfig();
  return { plantumlRenderer: mode, plantumlRendererRevision: `${jarPath}\n${javaPath}` };
}

let sharedRenderer: PlantUmlLocalRenderer | null = null;
/** 同時実行上限を全エディタで共有するため 1 インスタンスにする。 */
function getRenderer(): PlantUmlLocalRenderer {
  sharedRenderer ??= new PlantUmlLocalRenderer({
    spawn: (command, args, options) => spawn(command, [...args], options),
    isFile: (filePath) => {
      try {
        return fs.statSync(filePath).isFile();
      } catch {
        return false; // 不在・権限なしは「見つからない」として利用者へ案内する
      }
    },
  });
  return sharedRenderer;
}

/** 設定の見直しが必要な失敗は、図ごとではなくセッションで 1 回だけ通知する。 */
let setupNoticeShown = false;
function notifySetupProblem(err: PlantUmlRenderError, message: string): void {
  if (setupNoticeShown) {return;}
  if (err.kind !== 'jar-not-found' && err.kind !== 'java-not-found') {return;}
  setupNoticeShown = true;
  const { openSettings, selectJar } = UI_TEXT[hostLocale()];
  void vscode.window.showErrorMessage(message, selectJar, openSettings).then((choice) => {
    if (choice === selectJar) {void vscode.commands.executeCommand(SELECT_PLANTUML_JAR_COMMAND);}
    if (choice === openSettings) {void vscode.commands.executeCommand('workbench.action.openSettings', SECTION);}
  });
}

/**
 * webview の renderPlantUml 要求を処理し、renderPlantUmlResult を返す。
 * 描画方式が local でなければ実行しない（制限モード等で webview 側の状態が古くても Java を起動させない）。
 */
export async function handleRenderPlantUmlMessage(
  message: Record<string, unknown>,
  webview: vscode.Webview,
  locale: 'ja' | 'en',
): Promise<void> {
  const requestId = typeof message.requestId === 'string' ? message.requestId : '';
  const source = typeof message.source === 'string' ? message.source : '';
  if (!requestId) {return;}
  const reply = (body: { svg: string } | { error: string }): void => {
    void webview.postMessage({ type: 'renderPlantUmlResult', requestId, ...body });
  };

  const config = readPlantUmlConfig();
  if (config.mode !== 'local') {
    reply({ error: UI_TEXT[locale].disabled });
    return;
  }
  if (source.length > MAX_SOURCE_LENGTH) {
    reply({ error: formatPlantUmlRenderError(new PlantUmlRenderError('render-failed', 'source too large'), locale) });
    return;
  }
  try {
    const svg = await getRenderer().render(source, config);
    reply({ svg });
  } catch (err) {
    const text = formatPlantUmlRenderError(err, locale);
    MarkdownLogger.error(`PlantUML local render failed (jar=${config.jarPath}, java=${config.javaPath})`, err);
    reply({ error: text });
    if (err instanceof PlantUmlRenderError) {notifySetupProblem(err, text);}
  }
}

/** jar をファイル選択し、ユーザー設定へ保存して描画方式を local にする。 */
export function registerSelectPlantUmlJarCommand(): vscode.Disposable {
  return vscode.commands.registerCommand(SELECT_PLANTUML_JAR_COMMAND, async () => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      filters: { 'PlantUML jar': ['jar'] },
      title: UI_TEXT[hostLocale()].selectJar,
    });
    const file = picked?.[0];
    if (!file) {return;}
    const config = vscode.workspace.getConfiguration(SECTION);
    await config.update('jarPath', file.fsPath, vscode.ConfigurationTarget.Global);
    await config.update('renderer', 'local', vscode.ConfigurationTarget.Global);
    setupNoticeShown = false;
    MarkdownLogger.info(`PlantUML local renderer set to ${file.fsPath}`);
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage(UI_TEXT[hostLocale()].untrusted);
    }
  });
}
