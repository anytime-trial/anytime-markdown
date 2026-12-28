/**
 * 文書全体の置き換えを 1 件ずつ適用する。適用中に届いた編集は、最新の 1 件だけを残す。
 *
 * 並行に適用しないのは、置き換える範囲を適用前の行数から作るため。先の編集が行数を変えると、
 * 後の編集は古い範囲で適用されるか、版の不一致で拒否される。
 */
export class LatestEditQueue {
	private pending: string | null = null;
	private running = false;

	public constructor(
		private readonly apply: (text: string) => Promise<void>,
		private readonly onError: (error: unknown) => void,
	) {}

	/** 適用中か。文書の変更通知が自分の編集によるものかを見分けるために使う。 */
	public get isApplying(): boolean {
		return this.running;
	}

	public async push(text: string): Promise<void> {
		this.pending = text;
		if (this.running) return;
		this.running = true;
		try {
			while (this.pending !== null) {
				const next = this.pending;
				this.pending = null;
				try {
					await this.apply(next);
				} catch (error) {
					this.onError(error);
				}
			}
		} finally {
			this.running = false;
		}
	}
}
