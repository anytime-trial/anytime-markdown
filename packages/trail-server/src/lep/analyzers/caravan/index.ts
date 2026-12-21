import type { Analyzer, CaravanBookService } from '@anytime-markdown/trail-caravan-book';

import { BugHistoryCaravanAnalyzer } from './BugHistoryCaravanAnalyzer';
import { CodeCaravanAnalyzer } from './CodeCaravanAnalyzer';
import { DriftCaravanAnalyzer } from './DriftCaravanAnalyzer';
import { JudgmentLogCaravanAnalyzer } from './JudgmentLogCaravanAnalyzer';
import { CaravanWaveSessionProvider } from './CaravanWaveSessionProvider';
import { ReviewFindingCaravanAnalyzer } from './ReviewFindingCaravanAnalyzer';

export { CaravanAnalyzerBase } from './CaravanAnalyzerBase';
export { CaravanWaveSessionProvider } from './CaravanWaveSessionProvider';
export type { CaravanDbSessionFactory } from './CaravanWaveSessionProvider';
export { CodeCaravanAnalyzer } from './CodeCaravanAnalyzer';
export { BugHistoryCaravanAnalyzer } from './BugHistoryCaravanAnalyzer';
export { ReviewFindingCaravanAnalyzer } from './ReviewFindingCaravanAnalyzer';
export { DriftCaravanAnalyzer } from './DriftCaravanAnalyzer';
export { JudgmentLogCaravanAnalyzer } from './JudgmentLogCaravanAnalyzer';

export interface CaravanAnalyzerSet {
  analyzers: Analyzer[];
  provider: CaravanWaveSessionProvider;
}

export interface CreateCaravanAnalyzersOptions {
  /** `lep.json` の `analyzers.<id>.enabled === false` な analyzer id。登録せず Wave 3 で実行しない。 */
  disabledAnalyzerIds?: readonly string[];
}

/**
 * 5 個の memory analyzer を生成して返す。共有 {@link CaravanWaveSessionProvider} を内部に持ち、
 * 全 analyzer が同じ trail-caravan-book セッションを使う。返り値の `provider` は Wave 3 完了後の
 * `closeIfOpen()` 用に `AnalyzeAllRunner` へ渡す。
 *
 * 並び順は dependsOn を満たす (Drift は content の後、JudgmentLog は Review と Drift の後)。
 * `disabledAnalyzerIds` に含まれる analyzer は登録しない (lep.json の `analyzers.<id>.enabled:false`)。
 */
export function createCaravanAnalyzers(
  caravanBookService: CaravanBookService,
  opts: CreateCaravanAnalyzersOptions = {},
): CaravanAnalyzerSet {
  const provider = new CaravanWaveSessionProvider(() => caravanBookService.openScopeSession());
  const disabled = new Set(opts.disabledAnalyzerIds ?? []);
  const analyzers: Analyzer[] = [
    new CodeCaravanAnalyzer(provider),
    new BugHistoryCaravanAnalyzer(provider),
    new ReviewFindingCaravanAnalyzer(provider),
    new DriftCaravanAnalyzer(provider),
    new JudgmentLogCaravanAnalyzer(provider),
  ].filter((a) => !disabled.has(a.id));
  return { analyzers, provider };
}
