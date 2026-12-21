import type { CaravanDbConnection } from '../connection/types';

/**
 * 045: 判断ログ（log.md）の取り込み済みファイルの台帳（spec 31.trail/24 FR-JL-1。追加だけなので登録する）。
 *
 * 取り込み（runJudgmentLogIncremental）は、内容ハッシュが変わったファイルだけを読み直す。ハッシュの
 * 置き場所に caravan_pipeline_state を使わないのは、scope 列の CHECK が固定の値域
 * （review_incremental など）を持ち、ファイルごとの行もこの取り込みの scope も入らないため
 * （CHECK を広げるには表の作り直しが要る）。
 *
 * - content_hash: log.md の内容と、summary の代わりに使う index.md の行の説明を合わせたハッシュ
 * - pending_refs: 取り込んだ時点で書き込み先が見つからなかった参照の数（未取り込みの drift・指摘・
 *   振り返り、まだ作られていないテーブル）。0 より大きいファイルは、ハッシュが同じでも次の回に読み直す
 */
export function applyJudgmentLogSources(conn: CaravanDbConnection): void {
  conn.execMany(CREATE_JUDGMENT_LOG_SOURCES);
}

const TS_CHECK = (column: string): string =>
  `${column} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'
    OR ${column} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'`;

const CREATE_JUDGMENT_LOG_SOURCES = `CREATE TABLE IF NOT EXISTS caravan_judgment_log_sources (
  source_path  TEXT PRIMARY KEY CHECK (length(source_path) > 0),
  content_hash TEXT NOT NULL CHECK (length(content_hash) > 0),
  pending_refs INTEGER NOT NULL DEFAULT 0 CHECK (pending_refs >= 0),
  ingested_at  TEXT NOT NULL CHECK (${TS_CHECK('ingested_at')})
) STRICT`;
