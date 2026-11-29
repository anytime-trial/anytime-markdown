import type { CaravanDbConnection } from './connection/types';

/**
 * テーブル（FTS 仮想テーブル・ビューを含む）が存在するか。
 * 未移行の DB や取込を一度も走らせていない DB で、存在しないテーブルへの SELECT を例外にしないために使う。
 */
export function tableExists(db: CaravanDbConnection, name: string): boolean {
  const rows = db.exec(`SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?`, [name]);
  return (rows[0]?.values.length ?? 0) > 0;
}
