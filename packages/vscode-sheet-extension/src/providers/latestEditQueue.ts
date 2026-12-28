function toLf(text: string): string {
	return text.replace(/\r\n/g, '\n');
}

/**
 * 文書全体の置き換えを 1 件ずつ適用する。適用中に届いた編集は、最新の 1 件だけを残す。
 *
 * 並行に適用しないのは、置き換える範囲を適用前の行数から作るため。先の編集が行数を変えると、
 * 後の編集は古い範囲で適用されるか、版の不一致で拒否される。
 */
export class LatestEditQueue {
	private pending: string | null = null;
	private running = false;
	private applyingText: string | null = null;

	public constructor(
		private readonly apply: (text: string) => Promise<void>,
		private readonly onError: (error: unknown) => void,
	) {}

	/** 適用中の編集があるか。 */
	public get isBusy(): boolean {
		return this.running;
	}

	/** 適用中の編集による変更か。改行コードは文書の側で揃えられるので、違いとして扱わない。 */
	public isOwnChange(documentText: string): boolean {
		return this.applyingText !== null && toLf(this.applyingText) === toLf(documentText);
	}

	/** 待っている編集を捨てる。適用中の 1 件は取り消せない。 */
	public discardPending(): void {
		this.pending = null;
	}

	public async push(text: string): Promise<void> {
		this.pending = text;
		if (this.running) return;
		this.running = true;
		try {
			while (this.pending !== null) {
				const next = this.pending;
				this.pending = null;
				this.applyingText = next;
				try {
					await this.apply(next);
				} catch (error) {
					this.onError(error);
				} finally {
					this.applyingText = null;
				}
			}
		} finally {
			this.running = false;
		}
	}
}
