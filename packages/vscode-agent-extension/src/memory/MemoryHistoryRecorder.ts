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
  /** 履歴に保存できていないことを利用者へ知らせる。同じ内容では 1 度だけ呼ぶ。 */
  readonly notify: (message: string) => void;
}

const errorText = (err: unknown): string => (err instanceof Error ? (err.stack ?? err.message) : String(err));
/**
 * 利用者へ知らせるまでの連続失敗回数。複数のウィンドウが同時に保存すると片方は失敗するが、
 * 次の回で保存される。続くときは、残った index.lock などで履歴が止まっている。
 */
const FAILURES_BEFORE_NOTICE = 5;

/** 全プロジェクトの長期記憶の変更を、ローカル Git へ保存する。 */
export class MemoryHistoryRecorder {
  private running = false;
  private readonly notified = new Set<string>();
  private readonly failures = new Map<string, number>();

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
      this.failures.delete(store.project);
      if (result.committed > 0) logger.info(`[memory-history] ${store.project}: saved ${result.committed} file(s)`);
      this.reportSkipped(store, result.skipped);
    } catch (err) {
      const count = (this.failures.get(store.project) ?? 0) + 1;
      this.failures.set(store.project, count);
      logger.info(`[memory-history] ${store.project}: attempt ${count} failed, retry later: ${errorText(err)}`);
      if (count >= FAILURES_BEFORE_NOTICE) {
        this.notifyOnce(
          `記憶 ${store.project} の履歴を保存できていません。詳細は出力パネルを参照してください（${store.gitDir}）。`,
        );
      }
    }
  }

  private reportSkipped(store: MemoryStore, skipped: MemorySnapshotResult['skipped']): void {
    for (const { file, reason } of skipped) {
      this.notifyOnce(`記憶 ${store.project}/${file} は履歴に保存していません: ${reason}`);
    }
  }

  private notifyOnce(message: string): void {
    if (this.notified.has(message)) return;
    this.notified.add(message);
    this.options.logger.warn(`[memory-history] ${message}`);
    this.options.notify(message);
  }
}
