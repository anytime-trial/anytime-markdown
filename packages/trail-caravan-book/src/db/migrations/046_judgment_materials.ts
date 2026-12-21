import { ALTER_DOCTRINE_JUDGMENTS_ADD_MATERIALS_COLUMNS } from '@anytime-markdown/trail-activity';
import type { CaravanDbConnection } from '../connection/types';

/**
 * 046: 承認の判断の材料と成果物版の列を caravan_doctrine_judgments へ足す
 * （spec 31.trail/24 §2.3 の materials_json・artifact_versions_json。追加だけなので登録する）。
 *
 * caravan_doctrine_judgments はこの runner では作らない（043 の「runner の外で作るテーブルへの ALTER」と同じ）。
 * テーブルが在れば列を足し、無ければ何もしない。後から作られるテーブルは trail-activity の DDL が列を持つ。
 * 046 の後に旧 DDL の書き手が作ったテーブルを補うため、取り込みは書く前に
 * {@link ensureJudgmentMaterialsColumns} を呼ぶ（冪等）。
 */
export function applyJudgmentMaterials(conn: CaravanDbConnection): void {
  ensureJudgmentMaterialsColumns(conn);
}

/**
 * caravan_doctrine_judgments に材料の列が無ければ足す（冪等・純追加・NULL 許容）。テーブルが無ければ何もしない。
 *
 * 副作用: caravan-book.db のスキーマ変更（ALTER TABLE ADD COLUMN）。列順を新規 DB と揃えるため、
 * 043 の source_path を足した後に呼ぶこと（ALTER は末尾へ足す）。
 */
export function ensureJudgmentMaterialsColumns(conn: CaravanDbConnection): void {
  const table = 'caravan_doctrine_judgments';
  const exists = (conn.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [table])[0]?.values.length ?? 0) > 0;
  if (!exists) return;
  const present = new Set(
    (conn.exec(`SELECT name FROM pragma_table_info(?)`, [table])[0]?.values ?? []).map((r) => String(r[0])),
  );
  for (const { name, ddl } of ALTER_DOCTRINE_JUDGMENTS_ADD_MATERIALS_COLUMNS) {
    if (!present.has(name)) conn.execMany(ddl);
  }
}
