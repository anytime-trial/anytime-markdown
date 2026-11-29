/**
 * 取得結果の各項目に付ける出典の識別子（mcp-trail 要件 FR-20、提案 K2b）。
 *
 * 形は "<種別>:<ID>" に揃える（2026-11-29 人の判断、doctrine judgment 133）。種別を前置するのは、
 * 項目ごとに違う ID フィールド（commit_sha・finding_id・session_id…）を読み分けずに出典を辿れるようにし、
 * K3 で信頼区分（primary / agent / external）を種別から写像できるようにするため。
 */
export type SourceKind =
  /** git のコミット（不具合修正・共変更の根拠） */
  | 'commit'
  /** caravan_reviews の 1 件 */
  | 'review'
  /** caravan_review_findings の 1 件 */
  | 'finding'
  /** caravan_episodes の 1 件（会話の一区切り） */
  | 'episode'
  /** caravan_entities の 1 件 */
  | 'entity'
  /** caravan_edges の 1 件 */
  | 'edge'
  /** caravan_drift_events の 1 件 */
  | 'drift'
  /** caravan_code_facts の 1 件（コミットが記録されていないコードの記録） */
  | 'code_fact';

export type SourceRef = `${SourceKind}:${string}`;

export function sourceRef(kind: SourceKind, id: string): SourceRef {
  return `${kind}:${id}`;
}

/** 集約した項目に並べる出典の上限。応答量（NFR-02）を抑えつつ、どの記録から来たかを辿れるようにする */
export const MAX_SOURCES = 5;

export interface CappedSources {
  readonly sources: SourceRef[];
  /** 上限で省いた出典の件数。省いていなければ付けない */
  readonly sources_omitted?: number;
}

/** 重複を除き、先頭から MAX_SOURCES 件を残す。呼び出し側は新しい順など意味のある順で渡す */
export function capSources(refs: readonly SourceRef[]): CappedSources {
  const unique = [...new Set(refs)];
  if (unique.length <= MAX_SOURCES) return { sources: unique };
  return { sources: unique.slice(0, MAX_SOURCES), sources_omitted: unique.length - MAX_SOURCES };
}
