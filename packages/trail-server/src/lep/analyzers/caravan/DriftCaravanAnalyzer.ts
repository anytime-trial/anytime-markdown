import type { CaravanDbSession, ScopeResult } from '@anytime-markdown/trail-caravan-book';

import { CaravanAnalyzerBase } from './CaravanAnalyzerBase';

/**
 * 多源ドリフト検出 (drift detection)。純 SQL で動く。
 *
 * `caravan_edges` (spec/code が投入) と review/bug クラスタ結果を読むため、
 * **全 content analyzer の後**に走る必要がある (dependsOn 参照)。
 */
export class DriftCaravanAnalyzer extends CaravanAnalyzerBase {
  readonly id = 'DriftCaravanAnalyzer';
  readonly scopes = ['drift_detection'] as const;
  override readonly dependsOn: readonly string[] = [
    'CodeCaravanAnalyzer',
    'SpecCaravanAnalyzer',
    'ReviewFindingCaravanAnalyzer',
    'BugHistoryCaravanAnalyzer',
  ];

  protected runScope(session: CaravanDbSession): Promise<ScopeResult> {
    return session.runDrift();
  }
}
