// Phase 5 S3 (KB Persistence): グラフ系テーブルの破壊的書込直前に activity.db を
// whole-file で世代退避する Pre-write Snapshot の実体。
// 起動時バックアップ（.bak.N.gz・FileTrailStorage）とは独立した世代系列（.kb.N.gz）を持つ。

import { FileBackupManager, type FileBackupManagerOptions } from '@anytime-markdown/database-core/FileBackupManager';
import type {
  IKnowledgeBaseSnapshotter,
  KnowledgeBaseSnapshotEntry,
  KnowledgeBaseSnapshotResult,
  KnowledgeBaseWriteTrigger,
} from '@anytime-markdown/trail-activity';

import type { DbLogger } from './DbLogger';
import { assertNotProductionWriteDuringTests } from './TrailDatabase.guard';

/** 保持する KB スナップショット世代数 */
export const KB_SNAPSHOT_GENERATIONS = 3;
/** 同一系列への連続スナップショットを抑止するデバウンス（分）。分析 1 回は複数経路を連続で呼ぶため先頭 1 回だけ取る。 */
export const KB_SNAPSHOT_DEBOUNCE_MINUTES = 10;

export class FileKnowledgeBaseSnapshotter implements IKnowledgeBaseSnapshotter {
  private readonly manager: FileBackupManager;

  /**
   * @param options.snapshot   一貫コピーの書き出し関数。KB スナップショットは DB を開いたまま走るため、
   *                           本番では必ず SQLite 経由の関数を渡す（TrailDatabase が渡す）。
   * @param options.onlineCopy 復元で使う SQLite 経由のページコピー。本番では必ず渡す（TrailDatabase が渡す）。
   */
  constructor(
    dbPath: string,
    private readonly logger: DbLogger,
    options: Pick<FileBackupManagerOptions, 'snapshot' | 'onlineCopy'> = {},
  ) {
    this.manager = new FileBackupManager(
      dbPath,
      KB_SNAPSHOT_GENERATIONS,
      KB_SNAPSHOT_DEBOUNCE_MINUTES / (24 * 60), // 最新世代の mtime 間隔判定によるデバウンス
      assertNotProductionWriteDuringTests,
      { suffix: '.kb', latchPerInstance: false, snapshot: options.snapshot, onlineCopy: options.onlineCopy },
    );
  }

  snapshotBeforeDestructiveWrite(trigger: KnowledgeBaseWriteTrigger): KnowledgeBaseSnapshotResult {
    try {
      const created = this.manager.maybeRotate();
      if (created) {
        this.logger.info(`[kb-snapshot] created before ${trigger} write`);
      }
      return { created };
    } catch (err) {
      // fail-open: グラフ系は再分析で再生成可能な導出データであり、書込停止（分析パイプライン
      // 全停止）の方が被害が大きい。ただし silent にせず必ず警告を残す。
      this.logger.warn(
        `[kb-snapshot] failed (fail-open, trigger=${trigger}): ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
      );
      return { created: false };
    }
  }

  listSnapshots(): readonly KnowledgeBaseSnapshotEntry[] {
    return this.manager.listBackups();
  }

  restoreSnapshot(generation: number): Promise<{ restoredFrom: string; safetyCopy: string | null }> {
    // 復元失敗は throw（呼び出し側がエラーメッセージを表示する）
    return this.manager.restoreFromBackup(generation);
  }
}
