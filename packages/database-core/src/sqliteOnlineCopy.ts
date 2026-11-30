import type Database from 'better-sqlite3';

/** コピー元として開いた DB。better-sqlite3 の Database が満たす。 */
export interface OnlineCopySource {
  backup(destinationFile: string): Promise<unknown>;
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
}

/**
 * SQLite のオンラインバックアップ API で `fromPath` の全ページを `toPath` へ写す。
 *
 * `toPath` が別の接続（同じプロセス・別プロセスを問わない）に開かれていてもよい。書込は
 * SQLite のロックと WAL を通るので、開いたままの接続にも写した内容がそのまま見える。
 * fs で上書きすると、同じプロセスでは POSIX ロックが外れ、別プロセスの接続は旧 -wal を
 * 新しい本体へ重ねて壊す。ページ単位で写すため、壊れた DB の退避（安全コピー）にも使える。
 */
export async function copySqliteDbOnline(
  fromPath: string,
  toPath: string,
  opts: CopySqliteDbOnlineOptions = {},
): Promise<void> {
  const src = (opts.open ?? ((p: string) => openWithOwnBetterSqlite3(p, opts.nativeBinding)))(fromPath);
  try {
    await src.backup(toPath);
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
