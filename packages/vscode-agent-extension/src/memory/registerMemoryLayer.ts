import * as path from 'node:path';

import {
  claudeProjectsDir,
  listMemoryStores,
  listMemoryVersions,
  memoryRestoreCommand,
  prepareMemoryRestore,
  type MemoryStore,
} from '@anytime-markdown/agent-core';
import { formatLocalDateTime } from '@anytime-markdown/vscode-common';
import * as vscode from 'vscode';

import { removeMemoryHooks, setupMemoryHooks } from '../hooks/memoryHookSetup';
import { AgentLogger } from '../utils/AgentLogger';
import { MemoryHistoryRecorder } from './MemoryHistoryRecorder';

const RECORD_INTERVAL_MS = 60_000;
const DEFAULT_FLUSH_THRESHOLD_TOKENS = 240_000;

const errorText = (err: unknown): string => (err instanceof Error ? (err.stack ?? err.message) : String(err));

function applyHooks(extensionPath: string, enabled: boolean): void {
  const flushThresholdTokens = vscode.workspace
    .getConfiguration('anytimeAgent')
    .get<number>('memory.flushThresholdTokens', DEFAULT_FLUSH_THRESHOLD_TOKENS);
  try {
    const applied = enabled
      ? setupMemoryHooks({ bundlePath: path.join(extensionPath, 'dist', 'memory-hook.js'), flushThresholdTokens })
      : removeMemoryHooks();
    AgentLogger.info(`[memory] hooks ${enabled ? 'registered' : 'removed'}: ${applied}`);
  } catch (err) {
    AgentLogger.warn(`[memory] hook setup failed: ${errorText(err)}`);
  }
}

async function pickStore(): Promise<MemoryStore | undefined> {
  const stores = listMemoryStores(claudeProjectsDir());
  const picked = await vscode.window.showQuickPick(
    stores.map((store) => ({ label: store.project, store })),
    { title: '記憶の履歴: プロジェクト', placeHolder: 'プロジェクトを選択' },
  );
  return picked?.store;
}

async function showMemoryHistory(): Promise<void> {
  const store = await pickStore();
  if (store === undefined) return;
  const versions = await listMemoryVersions(store);
  if (versions.length === 0) {
    void vscode.window.showInformationMessage('記憶の履歴はまだありません。');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    versions.map((version) => ({
      label: version.file,
      description: formatLocalDateTime(version.committedAt) ?? version.committedAt,
      detail: version.sha.slice(0, 8),
      version,
    })),
    { title: '記憶の履歴（戻すコマンドをコピーします）', placeHolder: '戻したい版を選択', matchOnDescription: true },
  );
  if (picked === undefined) return;
  prepareMemoryRestore(store);
  // 今の記憶を上書きするため、ここでは実行しない。
  const command = memoryRestoreCommand(store, picked.version);
  await vscode.env.clipboard.writeText(command);
  void vscode.window.showInformationMessage(`戻すコマンドをコピーしました（実行はしていません）: ${command}`);
}

/** 記憶層（フック・履歴の保存・履歴の表示）を有効にする。 */
export function registerMemoryLayer(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('anytime-agent.showMemoryHistory', async () => {
      try {
        await showMemoryHistory();
      } catch (err) {
        AgentLogger.warn(`[memory-history] show failed: ${errorText(err)}`);
        void vscode.window.showErrorMessage('記憶の履歴を表示できませんでした。詳細は出力パネルを参照してください。');
      }
    }),
  );

  const enabled = vscode.workspace.getConfiguration('anytimeAgent').get<boolean>('memory.enabled', true);
  applyHooks(context.extensionPath, enabled);
  if (!enabled) return;

  const recorder = new MemoryHistoryRecorder({
    projectsDir: claudeProjectsDir(),
    logger: AgentLogger,
    notify: (message) => void vscode.window.showWarningMessage(message),
  });
  void recorder.record();
  const timer = setInterval(() => void recorder.record(), RECORD_INTERVAL_MS);
  timer.unref?.();
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
}
