/**
 * 取得結果の各項目に付ける出典の信頼区分（mcp-trail 要件 FR-22、提案 K3）。
 *
 * - primary: 機械が書いた事実（コミット・コード解析・不具合履歴・ドリフト検出）
 * - agent: エージェントが書いた要約・判断・会話・仕様書の起草
 * - external: 外部のモデル・PR・Issue から取り込んだ本文
 *
 * 判別できないものは external に倒す（fail-closed）。区分を誤って強く付けると、注入された文が
 * ゲート役の入力に一次記録として混ざるため。写像表は plan/20261130-mcp-trail-k3-trust.ja.md
 * （2026-11-30 人の判断、doctrine judgment 134）。
 */
export const TRUSTS = ['primary', 'agent', 'external'] as const;
export type Trust = (typeof TRUSTS)[number];

const RANK: Readonly<Record<Trust, number>> = { primary: 0, agent: 1, external: 2 };

export function isTrust(value: unknown): value is Trust {
  return typeof value === 'string' && (TRUSTS as readonly string[]).includes(value);
}

/** 複数の記録に由来する項目は、最も弱い区分を採る */
export function weakestTrust(...trusts: Trust[]): Trust {
  if (trusts.length === 0) return 'external';
  // 初期値は最も強い区分。どの要素と比べても弱い側が残るので、空でない入力の結果は変わらない
  return trusts.reduce<Trust>((a, b) => (RANK[a] >= RANK[b] ? a : b), 'primary');
}

/** 出自の列を持たない entity は、繋がる edge のうち最も強い区分を採る（論点 2 の人の判断） */
export function strongestTrust(trusts: Iterable<Trust>): Trust {
  let best: Trust | null = null;
  for (const t of trusts) {
    if (best === null || RANK[t] < RANK[best]) best = t;
  }
  return best ?? 'external';
}

/**
 * caravan_reviews 1 行の区分。取込時に caravan_reviews.trust へ書き、migration 037 の埋め戻しも
 * この関数を使う（写像を SQL と二重に持たない）。
 *
 * review_doc は reviewer の文字列でしか書き手を判別できない。Codex を含めば（Claude との連名でも）
 * external、Claude だけなら agent。空や人名など判別できないものは external に倒す。
 */
export function reviewTrust(sourceKind: string, reviewer: string): Trust {
  switch (sourceKind) {
    case 'session':
    case 'agent':
      return 'agent';
    case 'review_doc': {
      const r = reviewer.toLowerCase();
      if (r.includes('codex')) return 'external';
      return r.includes('claude') ? 'agent' : 'external';
    }
    default:
      // pr_comment と未知の種別
      return 'external';
  }
}

/** 指摘の抽出経路。パーサは本文の書き手の区分を変えないので、区分を下げない */
export function extractedByTrust(extractedBy: string): Trust {
  return extractedBy.startsWith('llm:') || extractedBy.startsWith('agent:') ? 'agent' : 'primary';
}

/** 指摘は親レビューの区分と抽出経路のうち弱いほう。親が引けなければ external */
export function findingTrust(parentReviewTrust: Trust | null, extractedBy: string): Trust {
  return weakestTrust(parentReviewTrust ?? 'external', extractedByTrust(extractedBy));
}

/**
 * edge の区分。spec は人の承認を経ていても起草はエージェントで、承認の有無を列から判別できないため
 * agent（論点 1 の人の判断）。review は親レビューに従い、辿れなければ external。
 */
export function edgeTrust(sourceType: string, parentReviewTrust: Trust | null): Trust {
  switch (sourceType) {
    case 'code':
    case 'bug_history':
      return 'primary';
    case 'conversation':
    case 'spec':
      return 'agent';
    case 'review':
      return parentReviewTrust ?? 'external';
    default:
      return 'external';
  }
}

/** exclude_trust の適用。省略時は何も除外しない（論点 4 の人の判断。既存の呼び出し側の結果を変えない） */
export function filterByTrust<T extends { readonly trust: Trust }>(
  items: readonly T[],
  exclude: readonly Trust[] | undefined,
): T[] {
  if (exclude === undefined || exclude.length === 0) return [...items];
  const excluded = new Set(exclude);
  return items.filter((item) => !excluded.has(item.trust));
}

export function isTrustExcluded(trust: Trust, exclude: readonly Trust[] | undefined): boolean {
  return exclude?.includes(trust) ?? false;
}
