import { FileBackupManager } from '@anytime-markdown/database-core/FileBackupManager';

import { BetterSqlite3CaravanDb } from './connection/BetterSqlite3CaravanDb';

export interface BackupCaravanBookDbOptions {
  /** 保持する世代数。0 以下でバックアップ無効。既定 1。 */
  readonly backupGenerations?: number;
  /**
   * バックアップ間隔（日）。0 で毎回作成、1 以上で .bak.1.gz が N 日以上
   * 古いときのみ作成。既定 1。
   */
  readonly backupIntervalDays?: number;
  /**
   * better-sqlite3 の native binary パス。同じプロセスで DB を開いている接続と
   * **同じ**バイナリを渡す（SQLite のコピーが 2 つあるとプロセス内のロック調停が効かない）。
   */
  readonly nativeBinding?: string;
}

/**
 * SQLite 経由で `dbPath` の一貫したコピーを `destPath` へ書き出す。
 *
 * DB ファイルを fs で読まない。開いている DB を同じプロセスから fs で読むと、fd を閉じた
 * 時点でそのプロセスの POSIX ロックが全部外れ、別プロセス（mcp-trail 等）が使用中の
 * `-wal` を削除できてしまう（2026-11-21 の caravan-book.db 破損の原因）。
 * `quick_check` が ok でなければ throw し、壊れた DB で良い世代を押し出さない。
 */
export function snapshotSqliteDb(dbPath: string, destPath: string, nativeBinding?: string): void {
  const conn = new BetterSqlite3CaravanDb({ filePath: dbPath, readOnly: true, nativeBinding });
  try {
    assertQuickCheckOk(dbPath, () => (conn.pragma('quick_check') as ReadonlyArray<Record<string, unknown>>));
    conn.run('VACUUM INTO ?', [destPath]);
  } finally {
    conn.close();
  }
}

/**
 * caravan-book.db を gzip 圧縮してローテーション保存する。
 *
 * trail-db の FileTrailStorage / FileBackupManager と同じ仕組みを trail-caravan-book
 * 用に薄くラップしたもの。退避は {@link snapshotSqliteDb}（SQLite 経由）で行う。DB ファイルが
 * 存在しない初回起動時は no-op で安全に抜ける。mtime ベースの interval 判定で
 * スロットリングされるため毎回の I/O は発生しない。
 *
 * @returns 実際に backup を作成した場合 true、throttled / 無効 / DB 不在で
 *          スキップした場合 false
 * @throws DB が quick_check を通らない場合（既存の世代は残る）
 */
export function backupCaravanBookDbFile(
  dbPath: string,
  opts: BackupCaravanBookDbOptions = {},
): boolean {
  const generations = opts.backupGenerations ?? 1;
  const intervalDays = opts.backupIntervalDays ?? 1;
  const manager = new FileBackupManager(dbPath, generations, intervalDays, undefined, {
    snapshot: (dest) => snapshotSqliteDb(dbPath, dest, opts.nativeBinding),
  });
  return manager.maybeRotate();
}

/**
 * `quick_check` が ok でなければ throw する。壊れ方によっては pragma 自体が
 * SQLITE_CORRUPT で throw するため、その場合も同じ形のエラーへ包む。
 */
function assertQuickCheckOk(dbPath: string, run: () => ReadonlyArray<Record<string, unknown>>): void {
  let results: string[];
  try {
    results = run().map((r) => String(Object.values(r)[0]));
  } catch (err) {
    throw new Error(`quick_check failed for ${dbPath}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  if (results.length !== 1 || results[0] !== 'ok') {
    throw new Error(`quick_check failed for ${dbPath}: ${results.slice(0, 5).join('; ')}`);
  }
}
