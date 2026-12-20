import {
  commitMemoryChanges,
  listMemoryStores,
  type MemorySnapshotResult,
  type MemoryStore,
} from '@anytime-markdown/agent-core';

export interface MemoryHistoryLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface MemoryHistoryRecorderOptions {
  readonly projectsDir: string;
  readonly logger: MemoryHistoryLogger;
  /** 秘密情報の疑いを利用者へ知らせる。同じ内容では 1 度だけ呼ぶ。 */
  readonly onSecretFound: (message: string) => void;
}

const errorText = (err: unknown): string => (err instanceof Error ? (err.stack ?? err.message) : String(err));
/** 複数の VS Code ウィンドウが同時に保存しようとした場合。次の回で保存されるので失敗ではない。 */
const isLockContention = (err: unknown): boolean => errorText(err).includes('index.lock');

/** 全プロジェクトの長期記憶の変更を、ローカル Git へ保存する。 */
export class MemoryHistoryRecorder {
  private running = false;
  private readonly notified = new Set<string>();

  constructor(private readonly options: MemoryHistoryRecorderOptions) {}

  /** 変更があれば保存する。前回の保存が終わっていなければ何もしない。 */
  async record(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const store of listMemoryStores(this.options.projectsDir)) await this.recordStore(store);
    } catch (err) {
      this.options.logger.warn(`[memory-history] failed: ${errorText(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async recordStore(store: MemoryStore): Promise<void> {
    const { logger } = this.options;
    try {
      const result = await commitMemoryChanges(store);
      if (result.committed > 0) logger.info(`[memory-history] ${store.project}: saved ${result.committed} file(s)`);
      this.reportSkipped(store, result.skipped);
    } catch (err) {
      const prefix = `[memory-history] ${store.project}:`;
      if (isLockContention(err)) logger.info(`${prefix} ${store.gitDir}/index.lock exists; retry later`);
      else logger.warn(`${prefix} ${errorText(err)}`);
    }
  }

  private reportSkipped(store: MemoryStore, skipped: MemorySnapshotResult['skipped']): void {
    for (const { file, findings } of skipped) {
      const places = findings.map((f) => `${f.line} 行目 ${f.label}`).join('、');
      const message = `記憶 ${store.project}/${file} に秘密情報の疑いがあるため、履歴に保存していません（${places}）。`;
      if (this.notified.has(message)) continue;
      this.notified.add(message);
      this.options.logger.warn(`[memory-history] ${message}`);
      this.options.onSecretFound(message);
    }
  }
}
