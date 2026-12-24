/**
 * `work` の完了を `timeoutMs` まで待つ。時間内に終われば 'settled'、終わらなければ 'timeout' を返す。
 * 時間内の失敗は呼び出し元へ伝える。見切った後の失敗は、待つ側がもう居ないので捨てる。
 */
export function settleWithin(work: Promise<unknown>, timeoutMs: number): Promise<'settled' | 'timeout'> {
	return new Promise<'settled' | 'timeout'>((resolve, reject) => {
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			resolve('timeout');
		}, timeoutMs);
		work.then(
			() => {
				clearTimeout(timer);
				resolve('settled');
			},
			(err: unknown) => {
				clearTimeout(timer);
				if (!timedOut) reject(err instanceof Error ? err : new Error(String(err)));
			},
		);
	});
}
