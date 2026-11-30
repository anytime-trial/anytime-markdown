import fs from 'node:fs';

import type Database from 'better-sqlite3';

/** better-sqlite3 の backup() が返す進捗。 */
export interface OnlineCopyProgress {
  readonly totalPages: number;
  readonly remainingPages: number;
}

/** コピー元として開いた DB。better-sqlite3 の Database が満たす。 */
export interface OnlineCopySource {
  backup(
    destinationFile: string,
    options?: { progress?: (info: OnlineCopyProgress) => number },
  ): Promise<OnlineCopyProgress>;
  close(): unknown;
}

export interface CopySqliteDbOnlineOptions {
  /**
   * コピー元を読み取り専用で開く関数。同じプロセスで対象 DB を開いている接続と**同じ** better-sqlite3
   * （同じ native binary）で開くこと。SQLite のコピーが 2 つあると、プロセス内のロック調停が効かず、
   * 片方が閉じた時点でもう片方の POSIX ロックが外れる。呼び出し側が自分のローダーを持つなら必ず渡す。
   */
  readonly open?: (path: string) => OnlineCopySource;
  /** `open` 未指定時に、database-core が解決する better-sqlite3 へ渡す native binary パス。 */
  readonly nativeBinding?: string;
  /** 書き戻し先のロックが取れなかったときの再試行回数（既定 10）。 */
  readonly busyRetries?: number;
  /** 再試行の間隔（ms・既定 200）。 */
  readonly busyRetryDelayMs?: number;
}

/** 1 step で写し切るためのページ数（progress の戻り値）。 */
const ALL_PAGES = 0x7fffffff;

/** 書き戻し先のロックが取れず、何も写せなかったことを表す。 */
export class SqliteOnlineCopyBusyError extends Error {
  constructor(toPath: string) {
    super(`destination database is busy or locked: ${toPath}`);
    this.name = 'SqliteOnlineCopyBusyError';
  }
}

/**
 * SQLite のオンラインバックアップ API で `fromPath` の全ページを `toPath` へ写す。
 *
 * `toPath` が別の接続（同じプロセス・別プロセスを問わない）に開かれていてもよい。書込は
 * SQLite のロックと WAL を通るので、開いたままの接続にも写した内容がそのまま見える。
 * fs で上書きすると、同じプロセスでは POSIX ロックが外れ、別プロセスの接続は旧 -wal を
 * 新しい本体へ重ねて壊す。ページ単位で写すため、壊れた DB の退避（安全コピー）にも使える。
 *
 * - 1 step で写し切る。既定の刻み（100 ページ）では、step の合間にコピー元へ書込があるたびに
 *   SQLite がコピーを最初からやり直し、書込が続く DB では終わらない。代わりに DB の大きさに
 *   比例してイベントループを止める（復元・退避は利用者が起こす操作なので許容する）
 * - better-sqlite3 の backup() は書き戻し先のロックが取れないと、何も写さずに 0 ページで resolve
 *   する。その場合は再試行し、それでも駄目なら {@link SqliteOnlineCopyBusyError} で reject する
 */
export async function copySqliteDbOnline(
  fromPath: string,
  toPath: string,
  opts: CopySqliteDbOnlineOptions = {},
): Promise<void> {
  const retries = opts.busyRetries ?? 10;
  const delayMs = opts.busyRetryDelayMs ?? 200;
  // 中身のある DB は必ず 1 ページ以上ある。0 ページで終わったら書き戻し先のロック待ちで写せていない
  const expectsPages = fs.statSync(fromPath).size > 0;
  const src = (opts.open ?? ((p: string) => openWithOwnBetterSqlite3(p, opts.nativeBinding)))(fromPath);
  try {
    for (let attempt = 0; ; attempt++) {
      const result = await src.backup(toPath, { progress: () => ALL_PAGES });
      if (!expectsPages || result.totalPages > 0) return;
      if (attempt >= retries) throw new SqliteOnlineCopyBusyError(toPath);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  } finally {
    src.close();
  }
}

function openWithOwnBetterSqlite3(fromPath: string, nativeBinding: string | undefined): OnlineCopySource {
  // 遅延 require: bundle 環境での解決パスの揺れを避ける（BetterSqlite3Adapter と同じ理由）
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
  const DatabaseCtor = require('better-sqlite3') as typeof Database;
  return new DatabaseCtor(fromPath, {
    readonly: true,
    fileMustExist: true,
    ...(nativeBinding ? { nativeBinding } : {}),
  });
}
