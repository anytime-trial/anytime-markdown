import {
  FLIGHT_REVIEW_CORRECTION_SOURCE_PATH_COLUMN,
  JUDGMENT_LOG_SOURCE_PATH_COLUMN,
} from '@anytime-markdown/trail-activity';
import type { CaravanDbConnection } from '../connection/types';

/**
 * 043: 判断ログ（log.md）の取り込み先を作る（spec 31.trail/24 §3.1・§4.2 の (a)。追加だけなので登録する）。
 *
 * 1. `caravan_judgment_log_entries` を作る。log.md の全項目を 1 行ずつ持つ（FR-JL-3）。
 * 2. 導出先に「どの log.md から導出したか」の列を足す（FR-JL-2 のファイル単位の置き換えに使う）。
 *    - `source_path`: caravan_instructions / caravan_instruction_sessions /
 *      caravan_doctrine_judgments / caravan_doctrine_point_resolutions（行ごと log.md から導出する）
 *    - `resolution_source_path`: caravan_drift_events（行は機械の検出が作り、解決だけを log.md から入れる）
 *    - `addressed_source_path`: caravan_review_findings（同上。対処のリンクだけを log.md から入れる）
 *    - `correction_source_path`: caravan_flight_reviews（同上。手動訂正だけを log.md から入れる）
 *
 * ## runner の外で作るテーブルへの ALTER
 * 上の 4 テーブルと caravan_flight_reviews は caravan-book.db に在るが、この runner では作らない。
 * 作るのは取り込み（pipeline/judgmentLog/ensureJudgmentLogTargetTables）と trail-db の
 * FlightRecordDatabase（DDL の正本は trail-activity の tables.ts）。そのため次のようにする。
 *
 * - テーブルが在れば列を足し、無ければ何もしない。後から作られるテーブルは trail-activity の DDL が
 *   列を持つ（CREATE と ALTER は同じ列定義の定数を参照する）。
 * - ここで CREATE IF NOT EXISTS はしない。FlightRecordDatabase の旧名（instructions 等）からの改名は
 *   「新名が無いとき」だけ行うので、旧名を確かめずに新名の空テーブルを作ると旧名側のデータと分裂する。
 *   旧名を確かめてから作るのは取り込み側の責務。
 * - 043 を当てた後に旧 DDL の書き手（リリース前の拡張）がテーブルを新規に作ると、列が欠ける。
 *   取り込み（runJudgmentLogIncremental）は書く前に {@link ensureJudgmentLogSourceColumns} を呼んで
 *   補うこと（冪等）。
 *
 * 再適用しても失敗しない（列の有無を確かめてから足す）。SQL ファイルでなく code 移行にしているのは
 * この存在確認のため（037〜039 と同じ理由）。
 */
export function applyJudgmentLogEntries(conn: CaravanDbConnection): void {
  conn.execMany(CREATE_JUDGMENT_LOG_ENTRIES);
  for (const idx of CREATE_JUDGMENT_LOG_ENTRY_INDEXES) conn.execMany(idx);
  ensureJudgmentLogSourceColumns(conn);
}

/**
 * log.md の 1 項目。ラベルの値域は判断ログの書式（spec §2.2）の 11 種類で、パーサの
 * JUDGMENT_LOG_LABELS と同じ。migration は凍結した値を持つ（定数を参照すると、ラベルを足したとき
 * 新規 DB と移行 DB で CHECK が食い違う。足すときは表の再作成の migration を別に書く）。
 *
 * - entry_at はブロックの見出しの時刻（UTC）
 * - children_json は子項目 `[{ key, value, lineNo }]` の配列
 * - (source_path, line_no) で一意。取り込みはファイル単位で消して入れ直すので、行番号で項目が決まる
 * - task_id・session_id に FK は張らない。指示とセッションの行もこの取り込みが導出するもので、
 *   caravan_instructions は他所が所有し FK を強制しない接続（foreign_keys=OFF）からも書かれるため
 * - updated_at を持たない。行は更新せず、置き換えで作り直すため
 */
const CREATE_JUDGMENT_LOG_ENTRIES = `CREATE TABLE IF NOT EXISTS caravan_judgment_log_entries (
  id            INTEGER PRIMARY KEY,
  task_id       TEXT NOT NULL CHECK (task_id GLOB 'TASK-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-?*'),
  session_id    TEXT NOT NULL CHECK (length(session_id) > 0),
  entry_at      TEXT NOT NULL CHECK (
    entry_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'
    OR entry_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'
  ),
  label         TEXT NOT NULL CHECK (label IN (
    '目的', '完了', '承認', '決定', '却下', '訂正', '残り',
    'drift 解決', 'レビュー対処', '緊急操作', '振り返り訂正'
  )),
  body          TEXT NOT NULL DEFAULT '',
  children_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(children_json) AND json_type(children_json) = 'array'),
  source_path   TEXT NOT NULL CHECK (length(source_path) > 0),
  line_no       INTEGER NOT NULL CHECK (line_no >= 1),
  created_at    TEXT NOT NULL CHECK (
    created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'
    OR created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'
  ),
  UNIQUE (source_path, line_no)
) STRICT`;

// source_path 単独の検索（ファイル単位の削除）は UNIQUE (source_path, line_no) の自動索引が先頭列で
// 賄うので、別の索引を作らない（同じ索引の二重定義になる）。
const CREATE_JUDGMENT_LOG_ENTRY_INDEXES: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_caravan_judgment_log_entries_task_id
     ON caravan_judgment_log_entries(task_id, entry_at)`,
];

interface SourceColumn {
  readonly table: string;
  readonly column: string;
  readonly definition: string;
}

/**
 * 導出先テーブルと、足す出所の列。caravan_drift_events と caravan_review_findings はこの runner が作る。
 *
 * resolution_source_path / addressed_source_path に「解決済み・対処済みの行に限る」CHECK を付けない。
 * ドリフト検出（drift/report.ts）は再発した行を resolved_at = NULL で開き直し、この列を知らないので、
 * CHECK があると開き直しの UPDATE が失敗して検出が止まる。開き直した行に残る出所の扱いは取り込み側の責務。
 */
const SOURCE_COLUMNS: readonly SourceColumn[] = [
  { table: 'caravan_instructions', column: 'source_path', definition: JUDGMENT_LOG_SOURCE_PATH_COLUMN },
  { table: 'caravan_instruction_sessions', column: 'source_path', definition: JUDGMENT_LOG_SOURCE_PATH_COLUMN },
  { table: 'caravan_doctrine_judgments', column: 'source_path', definition: JUDGMENT_LOG_SOURCE_PATH_COLUMN },
  {
    table: 'caravan_doctrine_point_resolutions',
    column: 'source_path',
    definition: JUDGMENT_LOG_SOURCE_PATH_COLUMN,
  },
  {
    table: 'caravan_flight_reviews',
    column: 'correction_source_path',
    definition: FLIGHT_REVIEW_CORRECTION_SOURCE_PATH_COLUMN,
  },
  {
    table: 'caravan_drift_events',
    column: 'resolution_source_path',
    definition: `resolution_source_path TEXT CHECK (resolution_source_path IS NULL OR length(resolution_source_path) > 0)`,
  },
  {
    table: 'caravan_review_findings',
    column: 'addressed_source_path',
    definition: `addressed_source_path TEXT CHECK (addressed_source_path IS NULL OR length(addressed_source_path) > 0)`,
  },
];

/**
 * 導出先のテーブルに出所の列が無ければ足す（冪等・純追加・NULL 許容）。テーブルが無ければ何もしない。
 *
 * 副作用: caravan-book.db のスキーマ変更（ALTER TABLE ADD COLUMN）。migration 043 と、
 * 取り込みの書き込み前の両方から呼ぶ（043 の後に旧 DDL で作られたテーブルを補うため）。
 */
export function ensureJudgmentLogSourceColumns(conn: CaravanDbConnection): void {
  for (const { table, column, definition } of SOURCE_COLUMNS) {
    if (!tableExists(conn, table) || columnExists(conn, table, column)) continue;
    conn.execMany(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
}

function tableExists(conn: CaravanDbConnection, name: string): boolean {
  const rows = conn.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return (rows[0]?.values.length ?? 0) > 0;
}

function columnExists(conn: CaravanDbConnection, table: string, column: string): boolean {
  const rows = conn.exec(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`, [table, column]);
  return (rows[0]?.values.length ?? 0) > 0;
}
