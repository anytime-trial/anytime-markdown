import type { DaemonLifecycleEvent } from '@anytime-markdown/trail-server/daemon';
import * as vscode from 'vscode';

import { TrailLogger } from '../utils/TrailLogger';

const RELOAD_LABEL = 'Reload Window';

function describeExit(code: number | null, signal: string | null): string {
  return `code=${code ?? 'null'}, signal=${signal ?? 'null'}`;
}

/**
 * trail-daemon の異常終了・復帰をログと通知に変える。
 * 自動復帰できる間はログだけに留め、利用者の操作が要る場合 (復帰断念・初期化の失敗) に通知する。
 */
export function handleDaemonLifecycle(event: DaemonLifecycleEvent): void {
  switch (event.kind) {
    case 'crashed':
      TrailLogger.error(
        `[trail-daemon] exited unexpectedly (${describeExit(event.code, event.signal)}); restarting in ${event.restartInMs}ms`,
      );
      return;
    case 'restarted':
      TrailLogger.info('[trail-daemon] restarted');
      return;
    case 'replayFailed':
      TrailLogger.error(`[trail-daemon] "${event.method}" failed after restart: ${event.error}`);
      notifyWithReload(`Anytime Trail: the Trail daemon restarted, but "${event.method}" failed. Some features are unavailable.`);
      return;
    case 'gaveUp':
      TrailLogger.error(
        `[trail-daemon] exited unexpectedly (${describeExit(event.code, event.signal)}); giving up automatic restart`,
      );
      notifyWithReload('Anytime Trail: the Trail daemon keeps stopping unexpectedly. Data import and the viewer are unavailable until you reload the window.');
      return;
  }
}

function notifyWithReload(message: string): void {
  void vscode.window.showErrorMessage(message, RELOAD_LABEL).then((picked) => {
    if (picked === RELOAD_LABEL) void vscode.commands.executeCommand('workbench.action.reloadWindow');
  });
}
