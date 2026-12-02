import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { truncateDetail, type IncompleteReason } from './incomplete';

type DriftSource = 'conversation' | 'spec' | 'code' | 'bug_history' | 'review';

export type DriftSourceEvidence = {
  source: DriftSource;
  items: Record<string, unknown>[];
};

export type ExplainDriftResult = {
  event_id: string;
  subject_entity_id: string;
  drift_type: string;
  severity: string;
  detail: Record<string, unknown>;
  sources: DriftSourceEvidence[];
  /** 取得元の一部が読めなかった（section_failed）。完全な応答では省く（FR-23） */
  incomplete?: IncompleteReason[];
};

function gatherConversationSource(
  db: CaravanDbConnection,
  subjectEntityId: string,
  convValue: string | null,
): DriftSourceEvidence | null {
  const epRows = db.exec(
    // caravan_episodes に content 列は無い（本文は raw_excerpt、要約は summary）。
    `SELECT COALESCE(NULLIF(me.summary, ''), me.raw_excerpt) AS content, me.recorded_at
     FROM caravan_episodes me
     JOIN caravan_episode_entities mee ON mee.episode_id = me.id
     WHERE mee.entity_id = ?
     ORDER BY me.recorded_at DESC LIMIT 3`,
    [subjectEntityId],
  );
  const items = (epRows[0]?.values ?? []).map((r) => ({
    content: r[0] as string,
    recorded_at: r[1] as string,
    excerpt: convValue ?? undefined,
  }));
  if (items.length > 0 || convValue) {
    return { source: 'conversation', items: convValue ? [{ value: convValue }, ...items] : items };
  }
  return null;
}

function gatherSpecSource(
  db: CaravanDbConnection,
  subjectEntityId: string,
  specValue: string | null,
): DriftSourceEvidence | null {
  const specRows = db.exec(
    `SELECT sd.rel_path, sd.title, sd.summary, sde.line_hint
     FROM caravan_spec_documents sd
     JOIN caravan_spec_doc_entities sde ON sde.spec_doc_id = sd.id
     WHERE sde.entity_id = ?
     LIMIT 3`,
    [subjectEntityId],
  );
  const items = (specRows[0]?.values ?? []).map((r) => ({
    rel_path: r[0] as string,
    title: r[1] as string,
    summary: r[2] as string,
    line_hint: r[3] as number | null,
    value: specValue ?? undefined,
  }));
  if (items.length > 0 || specValue) {
    return { source: 'spec', items: specValue && items.length === 0 ? [{ value: specValue }] : items };
  }
  return null;
}

function gatherCodeSource(
  db: CaravanDbConnection,
  subjectEntityId: string,
  codeValue: string | null,
): DriftSourceEvidence | null {
  const codeRows = db.exec(
    // caravan_code_facts は entity_id を持たない。File エンティティの canonical_name が
    // ファイルパスなので、それを結合キーにする（列名も実スキーマの fact_type / recorded_at）。
    //
    // canonical_name は canonicalize()（NFKC → trim → 小文字化 → 空白畳み込み）を通した値で、
    // file_path は原文のまま格納される。素の等値結合では大文字を含むパスが落ちる
    // （実測: 2,376 パス中 558 件しか一致しない）。パスに空白・全角は現れないため
    // 小文字化のみで canonicalize() と一致する。
    // LOWER() は file_path のインデックスを使えないが、対象は 25 万行程度で
    // explain_drift は対話的・低頻度のため許容する。
    `SELECT cf.file_path, cf.fact_type, cf.fact_value, cf.recorded_at
     FROM caravan_code_facts cf
     JOIN caravan_entities e ON e.canonical_name = LOWER(cf.file_path) AND e.type = 'File'
     WHERE e.id = ?
     ORDER BY cf.recorded_at DESC LIMIT 3`,
    [subjectEntityId],
  );
  const items = (codeRows[0]?.values ?? []).map((r) => ({
    file_path: r[0] as string,
    fact_type: r[1] as string,
    fact_value: r[2] as string,
    recorded_at: r[3] as string,
    value: codeValue ?? undefined,
  }));
  if (items.length > 0 || codeValue) {
    return { source: 'code', items: codeValue && items.length === 0 ? [{ value: codeValue }] : items };
  }
  return null;
}

function gatherBugHistorySource(
  db: CaravanDbConnection,
  subjectEntityId: string,
): DriftSourceEvidence | null {
  const bugRows = db.exec(
    `SELECT bf.id, bf.commit_sha, bf.subject_summary, bf.committed_at
     FROM caravan_bug_fixes bf
     WHERE bf.bug_entity_id = ?
     ORDER BY bf.committed_at DESC LIMIT 3`,
    [subjectEntityId],
  );
  const items = (bugRows[0]?.values ?? []).map((r) => ({
    bug_fix_id: r[0] as string,
    commit_sha: r[1] as string,
    subject: r[2] as string,
    committed_at: r[3] as string,
  }));
  if (items.length > 0) return { source: 'bug_history', items };
  return null;
}

function gatherReviewSource(
  db: CaravanDbConnection,
  subjectEntityId: string,
): DriftSourceEvidence | null {
  const reviewRows = db.exec(
    `SELECT rf.id, rf.category, rf.severity, rf.finding_text, rf.recorded_at
     FROM caravan_review_findings rf
     WHERE rf.finding_entity_id = ?
     ORDER BY rf.recorded_at DESC LIMIT 3`,
    [subjectEntityId],
  );
  const items = (reviewRows[0]?.values ?? []).map((r) => ({
    finding_id: r[0] as string,
    category: r[1] as string,
    severity: r[2] as string,
    finding_text: r[3] as string,
    recorded_at: r[4] as string,
  }));
  if (items.length > 0) return { source: 'review', items };
  return null;
}

/**
 * 5 ソース（conversation / spec / code / bug history / review）の根拠行を集め、
 * DB 行が無くても値が入っているソースは値だけの項目で補う。
 *
 * 取得元ごとの失敗はその取得元だけを欠かし、section_failed で申告する（FR-23）。
 * 黙って落とすと「この取得元に根拠なし」と読まれる。イベント本体の失敗は呼び出し側で投げる。
 */
function collectDriftSources(args: {
  db: CaravanDbConnection;
  subjectEntityId: string;
  values: { conv: string | null; spec: string | null; code: string | null };
  logger: CaravanLogger;
}): { sources: DriftSourceEvidence[]; failed: { source: DriftSource; error: string }[] } {
  const { db, subjectEntityId, values, logger } = args;
  const gatherers: readonly [DriftSource, () => DriftSourceEvidence | null][] = [
    ['conversation', () => gatherConversationSource(db, subjectEntityId, values.conv)],
    ['spec', () => gatherSpecSource(db, subjectEntityId, values.spec)],
    ['code', () => gatherCodeSource(db, subjectEntityId, values.code)],
    ['bug_history', () => gatherBugHistorySource(db, subjectEntityId)],
    ['review', () => gatherReviewSource(db, subjectEntityId)],
  ];
  const sources: DriftSourceEvidence[] = [];
  const failed: { source: DriftSource; error: string }[] = [];
  for (const [source, gather] of gatherers) {
    try {
      const evidence = gather();
      if (evidence) sources.push(evidence);
    } catch (err) {
      logger.error(`[explainDrift] ${source} fetch failed: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`);
      failed.push({ source, error: String(err) });
    }
  }

  // Always include non-empty values even if no DB rows
  const presentSources = new Set(sources.map((s) => s.source));
  if (!presentSources.has('conversation') && values.conv) {
    sources.push({ source: 'conversation', items: [{ value: values.conv }] });
  }
  if (!presentSources.has('spec') && values.spec) {
    sources.push({ source: 'spec', items: [{ value: values.spec }] });
  }
  if (!presentSources.has('code') && values.code) {
    sources.push({ source: 'code', items: [{ value: values.code }] });
  }

  return { sources, failed };
}

/**
 * ドリフトの根拠を 5 ソースから集める。
 *
 * イベントが無いときだけ null を返す。イベントの取得そのものの失敗は投げる（FR-23）。
 * 以前は両方を null に畳んでおり、DB の破損が「そのイベントは存在しない」と読まれていた。
 */
export function explainDrift(input: {
  db: CaravanDbConnection;
  event_id: string;
  logger: CaravanLogger;
}): ExplainDriftResult | null {
  const { db, event_id, logger } = input;

  const eventRows = db.exec(
    `SELECT id, subject_entity_id, predicate, drift_type, severity,
            conversation_value, spec_value, code_value, detail_json
     FROM caravan_drift_events WHERE id = ?`,
    [event_id],
  );
  const ev = eventRows[0]?.values?.[0];
  if (ev === undefined) return null;

  const subjectEntityId = ev[1] as string;
  const convValue = ev[5] as string | null;
  const specValue = ev[6] as string | null;
  const codeValue = ev[7] as string | null;

  const { sources, failed } = collectDriftSources({
    db,
    subjectEntityId,
    values: { conv: convValue, spec: specValue, code: codeValue },
    logger,
  });

  const result: ExplainDriftResult = {
    event_id,
    subject_entity_id: subjectEntityId,
    drift_type: ev[3] as string,
    severity: ev[4] as string,
    detail: parseDetail(ev[8], event_id, logger),
    sources,
  };
  if (failed.length === 0) return result;
  return {
    ...result,
    incomplete: [
      {
        kind: 'section_failed',
        sections: failed.map((f) => f.source),
        detail: truncateDetail(failed.map((f) => `${f.source}: ${f.error}`).join('; ')),
      },
    ],
  };
}

/** detail_json が壊れていれば空で返す。イベント自体は読めているので、根拠の表示は止めない */
function parseDetail(raw: unknown, eventId: string, logger: CaravanLogger): Record<string, unknown> {
  try {
    return JSON.parse(raw as string) as Record<string, unknown>;
  } catch (err) {
    logger.error(`[explainDrift] malformed detail_json event_id=${eventId}: ${String(err)}`);
    return {};
  }
}
