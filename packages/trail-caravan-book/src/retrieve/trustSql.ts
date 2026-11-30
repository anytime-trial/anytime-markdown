import type { CaravanDbConnection } from '../db/connection/types';
import { strongestTrust, isTrust, type Trust } from './trust';

/**
 * trust.ts の写像を SQL 式にしたもの。除外（exclude_trust）を LIMIT より前に掛けるため、区分を SQL で
 * 出す必要がある。後から JS で間引くと、上限まで返せる項目があっても返る件数が減り、total とも合わない。
 *
 * 写像の正本は trust.ts の関数。式との一致は __tests__/retrieve/trustSql.test.ts が実 DB で確かめる。
 */

/** 弱い順に並べるための順位（external が先頭） */
const WEAKEST_FIRST = `CASE r.trust WHEN 'external' THEN 0 WHEN 'agent' THEN 1 ELSE 2 END`;

/** findingTrust と同じ写像。`review` と `finding` は caravan_reviews / caravan_review_findings の別名 */
export function findingTrustSql(review: string, finding: string): string {
  return `CASE
    WHEN ${review}.trust IS NULL OR ${review}.trust = 'external' THEN 'external'
    WHEN ${review}.trust = 'agent'
      OR ${finding}.extracted_by LIKE 'llm:%' OR ${finding}.extracted_by LIKE 'agent:%' THEN 'agent'
    ELSE 'primary' END`;
}

/**
 * edgeTrust と同じ写像。review 由来の edge は、端点が指摘またはレビューの entity であることを手がかりに
 * 親レビューを引く（source_ref は経路ごとに形が違い、辿る鍵に使えない）。複数引けたら最も弱い区分を採り、
 * 引けなければ external に倒す。
 */
export function edgeTrustSql(edge: string): string {
  const ends = `(${edge}.subject_entity_id, ${edge}.object_entity_id)`;
  return `CASE ${edge}.source_type
    WHEN 'code' THEN 'primary'
    WHEN 'bug_history' THEN 'primary'
    WHEN 'conversation' THEN 'agent'
    WHEN 'spec' THEN 'agent'
    WHEN 'review' THEN COALESCE(
      (SELECT r.trust FROM caravan_review_findings f JOIN caravan_reviews r ON r.id = f.review_id
        WHERE f.finding_entity_id IN ${ends} ORDER BY ${WEAKEST_FIRST} LIMIT 1),
      (SELECT r.trust FROM caravan_reviews r
        WHERE r.review_entity_id IN ${ends} ORDER BY ${WEAKEST_FIRST} LIMIT 1),
      'external')
    ELSE 'external' END`;
}

/** `AND <式> NOT IN (...)` の断片。除外が無ければ空文字 */
export function trustExclusionSql(
  trustExpr: string,
  exclude: readonly Trust[] | undefined,
): { readonly sql: string; readonly params: Trust[] } {
  if (exclude === undefined || exclude.length === 0) return { sql: '', params: [] };
  const unique = [...new Set(exclude)];
  return { sql: ` AND (${trustExpr}) NOT IN (${unique.map(() => '?').join(', ')})`, params: unique };
}

/** SQL が返した区分の値。CHECK で守られているが、想定外の値は external に倒す */
export function toTrust(value: unknown): Trust {
  return isTrust(value) ? value : 'external';
}

/**
 * entity の区分（論点 2 の人の判断: 繋がる edge のうち最も強い区分。どの edge にも繋がらなければ external）。
 * 失効した edge（valid_to あり）は数えない。他の取得経路と同じく、今も有効な関係だけを根拠にする。
 * 端点ごとに区分の種類だけを DISTINCT で引くので、edge の多い File でも返る行は区分の数に収まる。
 */
export function resolveEntityTrusts(db: CaravanDbConnection, entityIds: readonly string[]): Map<string, Trust> {
  const ids = [...new Set(entityIds)];
  const seen = new Map<string, Trust[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return new Map();
  const rows = db.exec(
    `SELECT DISTINCT j.value, ${edgeTrustSql('e')}
       FROM json_each(?) j JOIN caravan_edges e ON e.subject_entity_id = j.value AND e.valid_to IS NULL
     UNION
     SELECT DISTINCT j.value, ${edgeTrustSql('e')}
       FROM json_each(?) j JOIN caravan_edges e ON e.object_entity_id = j.value AND e.valid_to IS NULL`,
    [JSON.stringify(ids), JSON.stringify(ids)],
  );
  for (const [id, trust] of rows[0]?.values ?? []) {
    seen.get(String(id))?.push(toTrust(trust));
  }
  return new Map([...seen].map(([id, trusts]) => [id, strongestTrust(trusts)]));
}
