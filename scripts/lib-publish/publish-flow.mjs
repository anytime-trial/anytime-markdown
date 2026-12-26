// 人の承認と 2FA のワンタイムコードを受け取って、承認した版だけを公開する流れ。
// 入出力（端末・npm）は呼び出し側が渡すので、流れだけをテストできる。

const OTP_PATTERN = /^\d{6}$/;

/** 6 桁のコードか、空（ブラウザでの確認）を受け取るまで聞き直す。 */
async function askOtp({ askSecret, log }) {
  for (;;) {
    const otp = await askSecret('2FA のワンタイムコード（6 桁）。ブラウザで確認する場合は空のまま Enter: ');
    if (otp === '' || OTP_PATTERN.test(otp)) return otp;
    log('コードは 6 桁の数字で入力する');
  }
}

/**
 * 表示済みの版を、人が `yes` と答えたときだけ順に公開する。
 *
 * 公開するのは、引数で受け取った一覧だけである。確認の表示と公開で一覧を読み直すと、その間に
 * 配布物を作り直されたとき、人が見ていない版を公開してしまう。各版は、公開の直前に
 * `isUnchanged` で、表示したときと同じ内容であることを確かめる。
 *
 * @param {ReadonlyArray<{name: string, version: string}>} libraries 公開する版（依存される側が先）
 * @param {object} deps
 * @param {(question: string) => Promise<string>} deps.ask 画面に表示される入力
 * @param {(question: string) => Promise<string>} deps.askSecret 画面に表示されない入力
 * @param {(lib: object, otp: string) => boolean} deps.publishOne 1 本を公開し、成否を返す
 * @param {(lib: object) => boolean} deps.isUnchanged 配布物が表示したときと同じか
 * @param {(message: string) => void} deps.log
 */
export async function publishWithApproval(libraries, deps) {
  const { ask, publishOne, isUnchanged, log } = deps;
  const answer = await ask('上の「公開する」の版を npm へ公開しますか？ 公開した版は取り下げられません (yes/no): ');
  if (answer !== 'yes') throw new Error('公開を取りやめた');

  let otp = await askOtp(deps);
  const remaining = [...libraries];
  while (remaining.length > 0) {
    const lib = remaining[0];
    const label = `${lib.name}@${lib.version}`;
    if (!isUnchanged(lib)) throw new Error(`${label} の配布物が、承認の後に変わった。最初からやり直す`);
    if (publishOne(lib, otp)) {
      log(`${label}: 公開した`);
      remaining.shift();
      continue;
    }
    // ワンタイムコードは 30 秒ほどで切れる。切れたら、新しいコードで同じ版から続ける。
    const retry = await ask(`${label} の公開が止まった（理由は上の npm の表示）。新しいコードで続けますか？ (yes/no): `);
    if (retry !== 'yes') throw new Error('公開が途中で止まった。やり直すと、公開済みの版を飛ばして続きから公開する');
    otp = await askOtp(deps);
  }
}
