import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';

export type ResolveDriftResult = {
  resolved: boolean;
};

/** 解消の区分（FR-50）。是正したか、意図的な逸脱として受け入れたか。 */
export const DRIFT_RESOLUTION_KINDS = ['fixed', 'accepted_deviation'] as const;
export type DriftResolutionKind = (typeof DRIFT_RESOLUTION_KINDS)[number];

function isDriftResolutionKind(value: unknown): value is DriftResolutionKind {
  return DRIFT_RESOLUTION_KINDS.some((k) => k === value);
}

/** 外部入力の区分を読む。省略（undefined / null）は null、未知の値は 'invalid'。 */
export function parseDriftResolutionKind(value: unknown): DriftResolutionKind | null | 'invalid' {
  if (value === undefined || value === null) return null;
  return isDriftResolutionKind(value) ? value : 'invalid';
}

export function resolveDrift(input: {
  db: CaravanDbConnection;
  event_id: string;
  resolution_note: string;
  /** null は区分不明（区分を尋ねない経路用）。MCP の resolve_drift は必須にしている */
  kind: DriftResolutionKind | null;
  resolved_at?: string;
  logger: CaravanLogger;
}): ResolveDriftResult {
  const { db, event_id, resolution_note, kind, logger } = input;
  const resolved_at = input.resolved_at ?? new Date().toISOString();

  try {
    // 区分が null のときは resolution_kind 列に触れない。HTTP の解消経路は migration を走らせずに
    // DB を開くので、039 より前の DB でも従来どおり解消できるようにするため（K8 独立レビュー指摘）。
    if (kind === null) {
      db.run(
        `UPDATE caravan_drift_events
         SET resolved_at = ?, resolution_note = ?
         WHERE id = ? AND resolved_at IS NULL`,
        [resolved_at, resolution_note, event_id],
      );
    } else {
      db.run(
        `UPDATE caravan_drift_events
         SET resolved_at = ?, resolution_note = ?, resolution_kind = ?
         WHERE id = ? AND resolved_at IS NULL`,
        [resolved_at, resolution_note, kind, event_id],
      );
    }
  } catch (err) {
    logger.error(
      `[resolveDrift] update failed event_id=${event_id}: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`,
    );
    return { resolved: false };
  }

  let changesRows: ReturnType<CaravanDbConnection['exec']>;
  try {
    changesRows = db.exec('SELECT changes()');
  } catch (err) {
    logger.error(`[resolveDrift] changes() failed: ${String(err)}`);
    return { resolved: false };
  }

  const changed = (changesRows[0]?.values?.[0]?.[0] as number) ?? 0;
  return { resolved: changed > 0 };
}
