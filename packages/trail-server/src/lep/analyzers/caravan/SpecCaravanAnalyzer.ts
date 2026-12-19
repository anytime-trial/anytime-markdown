import type { CaravanDbSession, ScopeResult } from '@anytime-markdown/trail-caravan-book';

import { CaravanAnalyzerBase } from './CaravanAnalyzerBase';

/**
 * spec ドキュメントの frontmatter と c4Scope の取り込み (spec incremental)。
 */
export class SpecCaravanAnalyzer extends CaravanAnalyzerBase {
  readonly id = 'SpecCaravanAnalyzer';
  readonly scopes = ['spec_incremental'] as const;

  protected runScope(session: CaravanDbSession): Promise<ScopeResult> {
    return session.runSpec();
  }
}
