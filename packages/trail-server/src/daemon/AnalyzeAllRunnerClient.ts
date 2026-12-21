// AnalyzeAllRunner の IPC プロキシ。extension はこの client を直接呼び出して
// daemon 内の実 AnalyzeAllRunner を操作する。BaseRunner の public API と互換性を持つ
// (extension / TrailDataServer 両方の使用方法に追従)。

import type { RunnerStatus } from '@anytime-markdown/trail-caravan-book';

import type { TrailDaemonHost } from './TrailDaemonHost';
import type { RunReason, SerializableAnalyzeAllConfig } from './trailDaemonProtocol';

export class AnalyzeAllRunnerClient {
  constructor(
    private readonly host: TrailDaemonHost,
    private readonly config: SerializableAnalyzeAllConfig,
  ) {}

  /** daemon 内で CaravanBookService + AnalyzeAllRunner を組み立てる。最初の一度だけ呼ぶ。 */
  async configure(): Promise<void> {
    await this.host.call('configure', this.config);
  }

  async runOnce(reason: RunReason): Promise<RunnerStatus> {
    return (await this.host.call('runOnce', { reason })) as RunnerStatus;
  }

  /** BaseRunner.start は同期 (void)。クライアント側も同期 API を保つため fire-and-forget。 */
  start(intervalMs: number, options: { runOnStart?: boolean; startupDelayMs?: number } = {}): void {
    this.fireAndForget('start', { intervalMs, options });
  }

  /** BaseRunner.stop と同様に同期 void。 */
  stop(): void {
    this.fireAndForget('stop');
  }

  /**
   * daemon の停止中は host.call が throw / reject する。start / stop は host が記録しており
   * 復帰時に反映されるため、呼び出し元 (activate の初期化処理) を巻き込んで失敗させない。
   */
  private fireAndForget(method: 'start' | 'stop', params?: unknown): void {
    const run = async (): Promise<void> => {
      await (params === undefined ? this.host.call(method) : this.host.call(method, params));
    };
    run().catch((err: unknown) => {
      // eslint-disable-next-line no-console
      console.error(`[AnalyzeAllRunnerClient] ${method} failed`, err);
    });
  }

  async pause(by: string): Promise<RunnerStatus> {
    return (await this.host.call('pause', { by })) as RunnerStatus;
  }

  async resume(): Promise<RunnerStatus> {
    return (await this.host.call('resume')) as RunnerStatus;
  }

  /** BaseRunner.getStatus は同期だが IPC のため非同期化。consumer 側で await が必要。 */
  async getStatus(): Promise<RunnerStatus> {
    return (await this.host.call('getStatus')) as RunnerStatus;
  }

  /**
   * 直近の Wave 1 (importAll) 結果。型は trail-server/runner/AnalyzeAllRunner の
   * ローカル型 `ImportAllResult = Awaited<ReturnType<TrailDatabase['importAll']>>`
   * に対応するが、export されていないため client では unknown で pass-through する。
   */
  async getLastImportResult(): Promise<unknown | null> {
    return await this.host.call('getLastImportResult');
  }

  async dispose(): Promise<void> {
    await this.host.call('dispose');
  }
}
