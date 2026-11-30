import { copySqliteDbOnline } from '@anytime-markdown/database-core/sqliteOnlineCopy';

import { openBetterSqlite3 } from './loadBetterSqlite3';

/**
 * SQLite 経由で `dbPath` の一貫したコピーを `destPath` へ書き出す（`FileBackupManager` の snapshot 用）。
 *
 * DB ファイルを fs で読まない。開いている DB を同じプロセスから fs で読むと、fd を閉じた
 * 時点でそのプロセスの POSIX ロックが全部外れ、別プロセスが使用中の `-wal` を削除できて
 * しまう（2026-11-21 の caravan-book.db 破損の原因）。同じプロセスの接続と同じ native binary
 * （`distPath`）で開くこと。SQLite のコピーが 2 つあると、プロセス内のロック調停が効かない。
 *
 * @throws `quick_check` が ok でない場合（壊れた DB で良い世代を押し出さない）
 */
export function snapshotSqliteDb(dbPath: string, destPath: string, distPath: string | null): void {
  const db = openBetterSqlite3(dbPath, { distPath, readonly: true });
  try {
    assertQuickCheckOk(dbPath, () => (db.pragma('quick_check') as ReadonlyArray<Record<string, unknown>>));
    db.prepare('VACUUM INTO ?').run(destPath);
  } finally {
    db.close();
  }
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

/**
 * 復元用の SQLite 経由ページコピー（`FileBackupManager` の onlineCopy 用）。TrailDatabase の接続と
 * 同じローダー・同じ native binary（`distPath` から解決）で開き、開いている接続を壊さずに書き戻す。
 * database-core 側の require に任せると、別の better-sqlite3（＝別の SQLite のコピー）に解決され得る。
 */
export function copySqliteDbOnlineWithDist(from: string, to: string, distPath: string | null): Promise<void> {
  return copySqliteDbOnline(from, to, {
    open: (p) => openBetterSqlite3(p, { distPath, readonly: true }),
  });
}
