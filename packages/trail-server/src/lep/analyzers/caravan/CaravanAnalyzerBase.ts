import type {
  Analyzer,
  AnalyzerContext,
  AnalyzerEvent,
  CaravanDbSession,
  PipelineScope,
  ScopeResult,
} from '@anytime-markdown/trail-caravan-book';

import type { CaravanWaveSessionProvider } from './CaravanWaveSessionProvider';

/**
 * Layer 3 (memory) analyzer の共通基底。
 *
 * 各 analyzer は trail-caravan-book の特定 scope を 1 つ担当する薄いラッパで、共有
 * {@link CaravanWaveSessionProvider} からセッションを取得して scope メソッドを呼ぶ。
 * cursor 管理 (`caravan_pipeline_state`) は trail-caravan-book 側 (run*Incremental) に閉じている。
 *
 * `wave_start:memory` を購読する (Wave 3 開始時に発火)。stage=memory の単独実行
 * (Wave 1/2 skip で `wave_complete:primary` が出ない) でも発火するため、stage に依存しない。
 * Wave 2 末尾の `PersistAnalyzer` save → Wave 3 開始 (`wave_start:memory`) の順序は
 * `LepOrchestrator` の Wave 境界 drain により保証される。
 */
export abstract class CaravanAnalyzerBase implements Analyzer {
  abstract readonly id: string;
  /** この analyzer が担当する pipeline scope（複数ある場合は全部を列挙する）。 */
  abstract readonly scopes: readonly PipelineScope[];
  readonly tier = 3 as const;
  readonly subscribes: readonly AnalyzerEvent['kind'][] = ['wave_start'];
  readonly emits: readonly AnalyzerEvent['kind'][] = [];
  readonly inputMode = 'event' as const;
  readonly dependsOn: readonly string[] = [];

  constructor(protected readonly provider: CaravanWaveSessionProvider) {}

  /** この analyzer が担当する scope を実行する。 */
  protected abstract runScope(session: CaravanDbSession): Promise<ScopeResult>;

  async onEvent(e: AnalyzerEvent, ctx: AnalyzerContext): Promise<void> {
    if (e.kind !== 'wave_start' || e.wave !== 'memory') return;

    const session = await this.provider.ensure();
    if (!session) {
      ctx.logger.info(`[${this.id}] skip: trail-caravan-book session unavailable (activity.db missing)`);
      return;
    }

    ctx.logger.info(`[${this.id}] start`);
    const result = await this.runScope(session);
    ctx.logger.info(`[${this.id}] done (scope=${result.scope}, status=${result.status})`);
    if (result.status === 'error') {
      throw new Error(result.error ?? `${this.id} failed`);
    }
  }
}
