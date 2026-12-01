import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { entityId } from '../canonical/entityId';

export type LinkReviewToCommitInput = {
  db: CaravanDbConnection;
  finding_id: string;
  commit_sha: string;
  addressed_at?: string;
  override_auto?: boolean;
  logger: CaravanLogger;
};

/**
 * linked が false のときは reason で理由を分ける。not_found は指摘が無い、already_linked は
 * 別のコミットに結び付け済みで override_auto が無い（previous_commit にそのコミット）。
 * DB の失敗は false に畳まず投げる（FR-11）。以前は失敗と「該当なし」が同じ linked: false だった
 */
export type LinkReviewToCommitResult =
  | {
      linked: true;
      finding_id: string;
      /** 追加した（またはすでにあった）Commit → addresses → ReviewFinding の edge */
      edge_id: string;
      previous_commit?: string;
    }
  | { linked: false; finding_id: string; reason: 'not_found' }
  | { linked: false; finding_id: string; reason: 'already_linked'; previous_commit: string };

export function linkReviewToCommit(input: LinkReviewToCommitInput): LinkReviewToCommitResult {
  const { db, finding_id, commit_sha, override_auto = false, logger } = input;
  const addressed_at = input.addressed_at ?? new Date().toISOString();

  const row = db.exec(
    `SELECT addressed_commit_sha, finding_entity_id
     FROM caravan_review_findings WHERE id = ?`,
    [finding_id],
  )[0]?.values?.[0];
  if (row === undefined) {
    logger.info(`[linkReviewToCommit] finding not found: ${finding_id}`);
    return { linked: false, finding_id, reason: 'not_found' };
  }

  const existingSha = typeof row[0] === 'string' ? row[0] : null;
  const findingEntityId = String(row[1]);
  if (existingSha !== null && !override_auto) {
    return { linked: false, finding_id, reason: 'already_linked', previous_commit: existingSha };
  }

  const addressesEdgeId = (sha: string) =>
    entityId('edge', `addresses:${entityId('Commit', sha)}:${findingEntityId}`);
  const commitEntityId = entityId('Commit', commit_sha);
  const edgeId = addressesEdgeId(commit_sha);
  const now = new Date().toISOString();
  // 指摘の更新と edge の追加は 1 つのトランザクションにする。以前は edge の失敗をログだけで
  // 握りつぶし、「対処済みだが addresses の edge が無い」指摘が linked: true のまま残っていた
  db.run('BEGIN IMMEDIATE');
  try {
    db.run(
      `UPDATE caravan_review_findings
       SET addressed_commit_sha = ?, addressed_at = ?
       WHERE id = ?`,
      [commit_sha, addressed_at, finding_id],
    );
    // OR IGNORE は使わない。OR IGNORE は CHECK 違反まで黙って捨てる。以前は source_type 'manual'・
    // confidence_label 'CONFIRMED' がどちらも CHECK に無く、この edge は一度も作られていなかった（K9）。
    // 値は ingest の linkAddresses に合わせ、人が指定した結び付けなので確信度だけ 1.0 / EXTRACTED にする。
    // 同じ ID の edge（ingest が INFERRED で推定したもの）があれば、人の確定として確信度を上げて開き直す
    db.run(
      `INSERT INTO caravan_entities
         (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
          first_seen_at, last_updated_at, recorded_at)
       VALUES (?, 'Commit', ?, ?, '[]', '[]', '{}', ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
      [commitEntityId, commit_sha, commit_sha, now, now, now],
    );
    db.run(
      `INSERT INTO caravan_edges
         (id, subject_entity_id, predicate, object_entity_id,
          valid_from, valid_to, recorded_at,
          source_type, source_ref, confidence, confidence_label, modality)
       VALUES (?, ?, 'addresses', ?, ?, NULL, ?, 'review', ?, 1.0, 'EXTRACTED', 'asserted')
       ON CONFLICT(id) DO UPDATE SET
         confidence = 1.0, confidence_label = 'EXTRACTED', valid_to = NULL, source_ref = excluded.source_ref`,
      [edgeId, commitEntityId, findingEntityId, now, now, `review_finding#${finding_id}`],
    );
    // 付け替えなら前のコミットの edge を閉じる。閉じないと有効な addresses が 2 本残り、
    // addressed_commit_sha と食い違う
    if (existingSha !== null && existingSha !== commit_sha) {
      db.run(
        `UPDATE caravan_edges SET valid_to = ? WHERE id = ? AND valid_to IS NULL`,
        [now, addressesEdgeId(existingSha)],
      );
    }
    db.run('COMMIT');
  } catch (err) {
    // ROLLBACK の失敗で元の例外を落とさない。SQLITE_FULL などでは SQLite が先に巻き戻しており、
    // ROLLBACK は「no transaction is active」で投げる（runKnowledgeGraphLayout と同じ扱い）
    try {
      db.run('ROLLBACK');
    } catch (rollbackErr) {
      logger.error(`[linkReviewToCommit] rollback failed finding=${finding_id}: ${String(rollbackErr)}`);
    }
    throw err;
  }

  return existingSha === null
    ? { linked: true, finding_id, edge_id: edgeId }
    : { linked: true, finding_id, edge_id: edgeId, previous_commit: existingSha };
}
