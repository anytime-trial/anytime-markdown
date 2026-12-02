import type { CaravanDbConnection } from '../connection/types';
import { reviewTrust } from '../../retrieve/trust';

/**
 * 037: レビューの信頼区分 caravan_reviews.trust（mcp-trail 要件 FR-22、提案 K3）。
 *
 * review_doc の書き手（Claude / Codex / 人）は reviewer の自由文字列でしか判別できない。取得のたびに
 * 文字列を解釈すると、判定がツールごとに散る。そのため取込時に区分を確定して列に持つ。
 *
 * 既定値は 'external'。区分を書かない旧い取込経路の行が、一次記録やエージェント生成として
 * 返らないようにする（fail-closed）。
 *
 * 埋め戻しは JS の reviewTrust を使う。同じ写像を SQL の CASE で二重に持たないため、SQL ファイルでなく
 * code 移行にしている。additive な列追加なので 12-step 再作成は不要。
 *
 * 索引 2 本は edge・entity の区分を親レビューへ辿るためのもの（finding_entity_id / review_entity_id）。
 */
export function applyReviewTrust(conn: CaravanDbConnection): void {
  // 列追加と埋め戻しを 1 トランザクションにする。さらに列の有無を見てから ALTER する。runner は apply の
  // 後にトランザクションの外で _migrations へ記帳するため、COMMIT と記帳の間で落ちると列だけが残る。
  // そのとき無条件の ALTER は重複列で失敗し、以降の migration が永久に進まない
  conn.execMany('BEGIN');
  try {
    addTrustColumn(conn);
    backfillReviewTrust(conn);
    conn.execMany('COMMIT');
  } catch (error) {
    conn.execMany('ROLLBACK');
    throw error;
  }
}

function hasTrustColumn(conn: CaravanDbConnection): boolean {
  const rows = conn.exec(`SELECT 1 FROM pragma_table_info('caravan_reviews') WHERE name = 'trust'`);
  return (rows[0]?.values.length ?? 0) > 0;
}

function addTrustColumn(conn: CaravanDbConnection): void {
  if (!hasTrustColumn(conn)) {
    conn.execMany(
      `ALTER TABLE caravan_reviews ADD COLUMN trust TEXT NOT NULL DEFAULT 'external'
         CHECK (trust IN ('primary', 'agent', 'external'))`,
    );
  }
  conn.execMany(
    [
      `CREATE INDEX IF NOT EXISTS idx_caravan_review_findings_finding_entity
         ON caravan_review_findings(finding_entity_id)`,
      `CREATE INDEX IF NOT EXISTS idx_caravan_reviews_review_entity
         ON caravan_reviews(review_entity_id)`,
    ].join(';\n'),
  );
}

/** 既存行の trust を source_kind と reviewer から書き直す。書き換えた行数を返す */
export function backfillReviewTrust(conn: CaravanDbConnection): number {
  const rows = conn.exec(`SELECT id, source_kind, reviewer, trust FROM caravan_reviews`)[0]?.values ?? [];
  let updated = 0;
  for (const [id, sourceKind, reviewer, current] of rows) {
    const trust = reviewTrust(String(sourceKind), String(reviewer ?? ''));
    if (trust === current) continue;
    conn.run(`UPDATE caravan_reviews SET trust = ? WHERE id = ?`, [trust, id]);
    updated++;
  }
  return updated;
}
