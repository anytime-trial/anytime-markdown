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

  const commitEntityId = entityId('Commit', commit_sha);
  const edgeId = entityId('edge', `addresses:${commitEntityId}:${findingEntityId}`);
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
    // 値は ingest の linkAddresses に合わせ、人が指定した結び付けなので確信度だけ 1.0 / EXTRACTED にする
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
       ON CONFLICT(id) DO NOTHING`,
      [edgeId, commitEntityId, findingEntityId, now, now, `review_finding#${finding_id}`],
    );
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return existingSha === null
    ? { linked: true, finding_id, edge_id: edgeId }
    : { linked: true, finding_id, edge_id: edgeId, previous_commit: existingSha };
}
