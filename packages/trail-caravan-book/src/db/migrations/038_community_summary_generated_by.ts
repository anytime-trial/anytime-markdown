import type { CaravanDbConnection } from '../connection/types';

/**
 * 038: コミュニティ要約の書き手 caravan_community_summaries.generated_by（mcp-trail 提案 K5・FR-40）。
 *
 * 要約は AI が後から付けるもので、どのモデルが書いたかで信頼の度合いが変わる。書き手を残さないと、
 * 要約を作り直すべきかどうかを後から判断できない。
 *
 * NULL 許容の純追加で、既存行は NULL（書き手不明）のまま残る。追加の前に列の有無を確かめるので、
 * SQL ファイルでなく code 移行にしている。runner は apply の後、トランザクションの外で _migrations へ
 * 記帳する。そのため、列を足した直後に落ちた DB でも、再実行が重複列で止まらない（037 と同じ理由）。
 */
export function applyCommunitySummaryGeneratedBy(conn: CaravanDbConnection): void {
  const rows = conn.exec(
    `SELECT 1 FROM pragma_table_info('caravan_community_summaries') WHERE name = 'generated_by'`,
  );
  if ((rows[0]?.values.length ?? 0) > 0) return;
  conn.execMany(`ALTER TABLE caravan_community_summaries ADD COLUMN generated_by TEXT`);
}
