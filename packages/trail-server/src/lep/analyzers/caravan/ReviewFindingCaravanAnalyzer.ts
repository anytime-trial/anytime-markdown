import type { CaravanDbSession, ScopeResult } from '@anytime-markdown/trail-caravan-book';

import { CaravanAnalyzerBase } from './CaravanAnalyzerBase';

/**
 * review .md / session から finding 抽出 (review incremental)。
 *
 * 見出しと 4 メタデータ、`問題:` / `提案:` を決定的に解析する。カテゴリを決められない指摘は
 * 'other' で取り込む。
 */
export class ReviewFindingCaravanAnalyzer extends CaravanAnalyzerBase {
  readonly id = 'ReviewFindingCaravanAnalyzer';
  readonly scopes = ['review_incremental'] as const;

  protected runScope(session: CaravanDbSession): Promise<ScopeResult> {
    return session.runReview();
  }
}
