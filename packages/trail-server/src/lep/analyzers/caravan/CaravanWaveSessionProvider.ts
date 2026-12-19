import type { CaravanDbSession } from '@anytime-markdown/trail-caravan-book';

/** Wave 3 開始時に trail-caravan-book セッションを open するファクトリ。null = activity.db 不在。 */
export type CaravanDbSessionFactory = () => Promise<CaravanDbSession | null>;

/**
 * Wave 3 の memory analyzer が共有する {@link CaravanDbSession} の管理。
 *
 * - `ensure()`: 最初の呼び出しでセッションを open し、以降は同じインスタンスを返す
 *   (analyzer ごとに DB を open すると ATTACH 競合・性能劣化するため共有が必須)。
 * - `closeIfOpen()`: セッションを閉じる。`AnalyzeAllRunner` が run の finally で呼ぶ。
 */
export class CaravanWaveSessionProvider {
  private session: CaravanDbSession | null = null;
  private opened = false;

  constructor(private readonly factory: CaravanDbSessionFactory) {}

  async ensure(): Promise<CaravanDbSession | null> {
    if (!this.opened) {
      this.opened = true;
      this.session = await this.factory();
    }
    return this.session;
  }

  closeIfOpen(): void {
    const s = this.session;
    this.session = null;
    this.opened = false;
    if (s) s.close();
  }

  get isOpen(): boolean {
    return this.session !== null;
  }
}
