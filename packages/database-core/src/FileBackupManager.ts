import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

/**
 * 同じ DB パスへの onlineCopy 復元をプロセス内で直列化する待ち行列（パス → 末尾の Promise）。
 * 並行に走ると、書き戻しの順序が呼び出し順と食い違い、安全コピーも同じ時点を二重に取る。
 */
const restoreQueues = new Map<string, Promise<unknown>>();

/** SQLite が DB として読めない（ヘッダ破損等）ことを表すエラーか。 */
function isUnreadableDbError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'SQLITE_NOTADB' || code === 'SQLITE_CORRUPT';
}

/** SQLite で開けない DB を、開いているプロセスがありうるため置き換えられないことを表す。 */
export class OfflineRestoreRequiredError extends Error {
  constructor(dbPath: string) {
    super(
      `${dbPath} is not readable by SQLite and its -wal/-shm files exist, so another process may still have it open. ` +
        'Stop every process using it (the trail daemon and other VS Code windows), confirm the -wal/-shm files are gone, then restore again.',
    );
    this.name = 'OfflineRestoreRequiredError';
  }
}

/**
 * 世代管理バックアップの 1 エントリ。UI に表示する際の情報源。
 */
export interface BackupEntry {
  /** 世代番号（1 が最新、N が最古） */
  readonly generation: number;
  /** バックアップファイルの絶対パス（.bak.N.gz） */
  readonly path: string;
  /** バックアップ作成日時 */
  readonly mtime: Date;
  /** gzip 圧縮後のバイト数 */
  readonly compressedSize: number;
}

/**
 * FileBackupManager の追加オプション。
 */
export interface FileBackupManagerOptions {
  /**
   * バックアップファイルのサフィックス（既定 `.bak`）。
   * 用途別に独立した世代系列を持たせる（例: KB Pre-write Snapshot は `.kb`）。
   */
  readonly suffix?: string;
  /**
   * false にするとインスタンス内 1 回制限（ラッチ）を外し、呼び出しごとに
   * interval（最新世代の mtime）判定へ委ねる（既定 true = 従来挙動）。
   * 書込のたびに発火し得る Pre-write Snapshot 用途で使う。
   */
  readonly latchPerInstance?: boolean;
  /**
   * DB の一貫したコピーを `destPath` へ書き出す関数。指定すると退避（{@link FileBackupManager.maybeRotate}）で
   * DB ファイルを fs で開かない。復元は {@link FileBackupManagerOptions.onlineCopy} が担う。
   *
   * 開いている SQLite DB を同じプロセスから fs で読んではならない。fd を閉じた時点で、そのプロセスが
   * 持つ POSIX ロックが inode 単位で全部外れ、別プロセスが使用中の `-wal` を削除できてしまう
   * （2026-11-21 の caravan-book.db 破損の原因）。DB を開いているプロセスでは、SQLite 経由
   * （`VACUUM INTO` 等）で書き出す関数を渡す。throw すれば世代は動かさない（検査失敗の表明にも使う）。
   */
  readonly snapshot?: (destPath: string) => void;
  /**
   * `from` の DB の全ページを `to` へ SQLite 経由で写す関数（オンラインバックアップ API。
   * database-core の {@link copySqliteDbOnline} を想定）。指定すると復元
   * （{@link FileBackupManager.restoreFromBackup}）は安全コピーも書き戻しもこの関数で行い、DB ファイルを
   * fs で開かない。開いている DB を fs で上書きすると、同じプロセスでは POSIX ロックが外れ、別プロセスの
   * 接続は旧 -wal を新しい本体へ重ねて壊すため、DB を開いているプロセスがありうるなら必ず渡す。
   * 未指定時の fs による上書きは、どのプロセスも DB を開いていないときだけ安全。
   */
  readonly onlineCopy?: (from: string, to: string) => Promise<void>;
}

/** {@link FileBackupManager.restoreFromBackup} の結果。 */
export interface RestoreResult {
  readonly restoredFrom: string;
  readonly safetyCopy: string | null;
}

/**
 * SQLite DB ファイルの世代管理バックアップ。
 *
 * 任意の DB ファイルに対して `.bak.1.gz` → `.bak.N.gz` の gzip 圧縮ローテーション
 * を行う。SQLite ファイルは冗長性が高く、gzip level 1 でも 30〜50% 程度まで
 * 縮むためディスク使用量を大幅に抑えられる。
 *
 * 既定ではこのインスタンスの生存期間内で最初の `maybeRotate()` 呼び出し時にだけ
 * 既存 DB を圧縮ローテーションし、それ以降は no-op（1 セッション 1 回）。
 * `latchPerInstance: false` を指定すると呼び出しごとに interval 判定で
 * ローテーションする（デバウンスは `backupIntervalDays` の小数指定で分単位にできる）。
 */
export class FileBackupManager {
  /** デフォルトのバックアップ世代数。利用側で上書き可能。 */
  static readonly DEFAULT_BACKUP_GENERATIONS = 1;
  /** gzip 圧縮レベル。起動時のブロッキング時間を短縮するため level 1 を採用。 */
  private static readonly GZIP_LEVEL = 1;
  /**
   * gzip を試みる上限。Node の Buffer 上限（2 GiB）にマージンを引いた値。
   * これを超える DB は非圧縮コピーへフォールバックする（`compressTo` 参照）。
   */
  private static readonly DEFAULT_MAX_GZIP_BYTES = 1_500_000_000;
  /** gzip 上限（テストから差し替えられるようインスタンス値として持つ）。 */
  private readonly maxGzipBytes: number = FileBackupManager.DEFAULT_MAX_GZIP_BYTES;
  private backupDone = false;
  private readonly suffix: string;
  private readonly latchPerInstance: boolean;
  private readonly snapshot: ((destPath: string) => void) | undefined;
  private readonly onlineCopy: ((from: string, to: string) => Promise<void>) | undefined;

  /**
   * @param dbPath              対象 DB ファイルの絶対パス
   * @param backupGenerations   保持する世代数（0 以下はバックアップ無効）
   * @param backupIntervalDays  バックアップ間隔（日）。0 = 常に作成、正の値 = 最新世代が N 日以上古い場合のみ作成。小数可（例: 10 分 = 10 / (24 * 60)）
   * @param preWriteGuard       書き込み直前に呼ばれる任意のガード。テスト環境で保護領域への書き込みを止める用途。throw すれば操作は中断される。
   * @param options             サフィックス・ラッチ挙動の上書き（{@link FileBackupManagerOptions}）
   */
  constructor(
    private readonly dbPath: string,
    private readonly backupGenerations: number = FileBackupManager.DEFAULT_BACKUP_GENERATIONS,
    private readonly backupIntervalDays: number = 1,
    private readonly preWriteGuard?: (targetPath: string) => void,
    options?: FileBackupManagerOptions,
  ) {
    this.suffix = options?.suffix ?? '.bak';
    this.latchPerInstance = options?.latchPerInstance ?? true;
    this.snapshot = options?.snapshot;
    this.onlineCopy = options?.onlineCopy;
  }

  /**
   * 必要であればバックアップをローテートする。
   *
   * - ラッチ有効（既定）で既に実行済み (`backupDone=true`) なら no-op
   * - `shouldBackup()` が false なら no-op
   * - それ以外は `rotateBackups()` を実行
   *
   * @returns 実際にバックアップを作成した場合 true
   */
  maybeRotate(): boolean {
    if (this.latchPerInstance && this.backupDone) return false;
    if (!this.shouldBackup()) {
      this.backupDone = true;
      return false;
    }
    this.preWriteGuard?.(this.dbPath);
    const created = this.rotateBackups();
    this.backupDone = true;
    return created;
  }

  /**
   * バックアップを作成すべきか判定する。
   * - `backupGenerations <= 0`: 常に false
   * - `backupIntervalDays === 0`: 常に true
   * - `backupIntervalDays > 0`: 最新世代が存在しない、または mtime が N 日以上前の場合のみ true
   */
  private shouldBackup(): boolean {
    if (this.backupGenerations <= 0) return false;
    if (this.backupIntervalDays === 0) return true;
    // gzip 世代（.bak.1.gz）だけを見ると、2 GiB 超で作られた非圧縮世代（.bak.1）が
    // 「無い」扱いになり、巨大 DB ほど起動のたびに再コピーしてしまう（cross-review 合意指摘）。
    const bak1 = this.existingBackupPath(1);
    if (bak1 === null) return true;
    const { mtime } = fs.statSync(bak1);
    const daysSince = (Date.now() - mtime.getTime()) / (1000 * 60 * 60 * 24);
    return daysSince >= this.backupIntervalDays;
  }

  /**
   * 既存 DB ファイルを `.bak.1.gz` へ、`.bak.1.gz` → `.bak.2.gz` → … と
   * シフトする。最古世代は上書きで破棄される。DB ファイルが存在しないケース
   * （新規作成中）は通常動作として無視し false を返す（「作成済み」の誤報防止）。
   *
   * @returns 実際に世代ファイルを作成した場合 true
   */
  private rotateBackups(): boolean {
    if (!fs.existsSync(this.dbPath)) return false;

    // 先に新世代を一時ファイルへ作り切る。旧世代の削除・シフトは成功後にだけ行う。
    // 旧実装は「最古世代を削除 → 圧縮」の順で、generations=1 では圧縮が失敗すると
    // 唯一のバックアップを失ったまま新規も作れなかった（2026-07-17 の事故で顕在化）。
    const tmp = `${this.backupPath(1)}.tmp-${process.pid}`;
    let produced: string;
    try {
      produced = this.compressTo(this.dbPath, tmp);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }

    // 削除・シフトは gzip / 非圧縮の**両形式を同じ世代系列**として扱う。片方だけを見ると、
    // 巨大 DB の非圧縮世代がシフトから漏れて内容が固着し、保持上限外にも残る（cross-review 合意指摘）。
    this.removeGeneration(this.backupGenerations);
    for (let gen = this.backupGenerations - 1; gen >= 1; gen -= 1) {
      this.shiftGeneration(gen, gen + 1);
    }
    // 非圧縮フォールバック時は .gz を名乗らせない（復元側が形式を取り違えないように）
    const dest = produced === 'gzip' ? this.backupPath(1) : this.uncompressedBackupPath(1);
    fs.renameSync(tmp, dest);
    return true;
  }

  /**
   * DB ファイルを `dest` へ退避する。戻り値は採用した方式。
   *
   * `zlib.gzipSync` は入力を Buffer に載せるため、Node の Buffer 上限（2 GiB）を超える
   * DB では `fs.readFileSync` の時点で `RangeError` になる（2026-07-17 に activity.db 2.1GB で
   * 実際に発生し、拡張が起動不能になった）。サイズで崖を作らないため、上限に近い DB は
   * gzip を諦めて `copyFileSync`（Buffer を経由しない）で**バックアップ自体は必ず残す**。
   */
  private compressTo(src: string, dest: string): 'gzip' | 'copy' {
    if (this.snapshot) return this.compressSnapshotTo(dest);
    if (fs.statSync(src).size > this.maxGzipBytes) {
      fs.copyFileSync(src, dest);
      return 'copy';
    }
    const gz = zlib.gzipSync(fs.readFileSync(src), { level: FileBackupManager.GZIP_LEVEL });
    fs.writeFileSync(dest, gz);
    return 'gzip';
  }

  /**
   * {@link FileBackupManagerOptions.snapshot} で書き出した一貫コピーを `dest` へ退避する。
   * 中間ファイルは成功・失敗とも消す。読むのは中間ファイルだけで、DB ファイルには触れない。
   */
  private compressSnapshotTo(dest: string): 'gzip' | 'copy' {
    const raw = `${dest}.snapshot`;
    try {
      if (fs.existsSync(raw)) fs.unlinkSync(raw); // VACUUM INTO は既存ファイルへ書けない
      this.snapshot!(raw);
      if (fs.statSync(raw).size > this.maxGzipBytes) {
        fs.renameSync(raw, dest);
        return 'copy';
      }
      fs.writeFileSync(dest, zlib.gzipSync(fs.readFileSync(raw), { level: FileBackupManager.GZIP_LEVEL }));
      return 'gzip';
    } finally {
      if (fs.existsSync(raw)) fs.unlinkSync(raw);
    }
  }

  /** 非圧縮フォールバック世代のパス（`.bak.N`。gzip 世代は `.bak.N.gz`）。 */
  private uncompressedBackupPath(generation: number): string {
    return `${this.dbPath}${this.suffix}.${generation}`;
  }

  /** 世代番号からバックアップファイルの絶対パスを導出。 */
  private backupPath(generation: number): string {
    return `${this.dbPath}${this.suffix}.${generation}.gz`;
  }

  /**
   * 現存する世代バックアップを世代番号昇順（1=最新）で返す。UI 表示向け。
   */
  listBackups(): readonly BackupEntry[] {
    const entries: BackupEntry[] = [];
    for (let gen = 1; gen <= this.backupGenerations; gen += 1) {
      // gzip 世代（.bak.N.gz）と、2 GiB 超で gzip を諦めた非圧縮世代（.bak.N）の両方を見る。
      // 片方しか見ないと、巨大 DB のバックアップが「存在しない」ことにされて復元できない。
      const bakPath = this.existingBackupPath(gen);
      if (bakPath === null) continue;
      const stat = fs.statSync(bakPath);
      entries.push({
        generation: gen,
        path: bakPath,
        mtime: stat.mtime,
        compressedSize: stat.size,
      });
    }
    return entries;
  }

  /**
   * 指定世代のバックアップを展開して DB ファイルへ復元する。
   * 復元前に現在の DB をタイムスタンプ付き安全コピー
   * (`.restore-safety-<epoch>`) として退避する。
   *
   * @throws 指定世代のバックアップが存在しない場合 Error を投げる
   */
  async restoreFromBackup(generation: number): Promise<RestoreResult> {
    const gzPath = this.backupPath(generation);
    const plainPath = this.uncompressedBackupPath(generation);
    // TOCTOU 競合を避けるため existsSync を使わず、直接 read を試みて ENOENT で判定。
    let compressed: Buffer | null = null;
    try {
      compressed = fs.readFileSync(gzPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      // gzip 世代が無ければ非圧縮世代（2 GiB 超で gzip を諦めた場合）を探す
      if (!fs.existsSync(plainPath)) {
        throw new Error(`Backup not found: ${gzPath}`);
      }
    }
    this.preWriteGuard?.(this.dbPath);
    if (this.onlineCopy) {
      const onlineCopy = this.onlineCopy;
      const run = (): Promise<RestoreResult> => this.restoreOnline(onlineCopy, compressed, gzPath, plainPath);
      const prev = restoreQueues.get(this.dbPath) ?? Promise.resolve();
      const next = prev.then(run, run);
      const tail = next.catch(() => undefined);
      restoreQueues.set(this.dbPath, tail);
      void tail.then(() => {
        if (restoreQueues.get(this.dbPath) === tail) restoreQueues.delete(this.dbPath);
      });
      return next;
    }
    const safetyPath = `${this.dbPath}.restore-safety-${Date.now()}`;
    let safetyCopy: string | null = null;
    try {
      fs.copyFileSync(this.dbPath, safetyPath, fs.constants.COPYFILE_EXCL);
      safetyCopy = safetyPath;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // ENOENT: 既存 DB なしのため safetyCopy は作らない
      // EEXIST: 同時呼び出しで衝突、こちらの copy は諦める
      if (code !== 'ENOENT' && code !== 'EEXIST') throw err;
    }
    if (compressed !== null) {
      fs.writeFileSync(this.dbPath, zlib.gunzipSync(compressed));
      return { restoredFrom: gzPath, safetyCopy };
    }
    // 非圧縮世代は Buffer を経由せずコピーで戻す（2 GiB 超でも復元できる）
    fs.copyFileSync(plainPath, this.dbPath);
    return { restoredFrom: plainPath, safetyCopy };
  }

  /**
   * 安全コピーと書き戻しを `onlineCopy`（SQLite 経由）で行う復元。DB ファイルは fs で開かない。
   * gzip 世代は呼び出しごとに一意な中間ファイルへ展開してから写し、成功・失敗とも消す。
   *
   * 現在の DB を SQLite が読めない（ヘッダ破損等）ときだけ fs へ切り替える。安全コピーは fs で
   * 写す（SQLite で開けない以上、ロック調停の対象になる接続も無い）。書き戻しは -wal / -shm が
   * 無いときに限り、別名へ書いてから rename で置き換える。WAL の接続は必ず -shm を持つので、
   * 残っていれば開いているプロセスがありうるとみなし {@link OfflineRestoreRequiredError} で止める。
   */
  private async restoreOnline(
    onlineCopy: (from: string, to: string) => Promise<void>,
    compressed: Buffer | null,
    gzPath: string,
    plainPath: string,
  ): Promise<RestoreResult> {
    const safetyCopy = fs.existsSync(this.dbPath) ? await this.takeSafetyCopy(onlineCopy) : null;
    if (compressed === null) {
      await this.writeBack(onlineCopy, plainPath);
      return { restoredFrom: plainPath, safetyCopy };
    }
    const source = `${this.dbPath}.restore-src-${randomUUID()}`;
    try {
      fs.writeFileSync(source, zlib.gunzipSync(compressed));
      await this.writeBack(onlineCopy, source);
    } finally {
      for (const p of [source, `${source}-wal`, `${source}-shm`]) {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
    }
    return { restoredFrom: gzPath, safetyCopy };
  }

  /** 現在の DB を一意な名前の安全コピーへ退避し、そのパスを返す。 */
  private async takeSafetyCopy(onlineCopy: (from: string, to: string) => Promise<void>): Promise<string> {
    const base = `${this.dbPath}.restore-safety-${Date.now()}`;
    let safetyPath = base;
    for (let n = 1; fs.existsSync(safetyPath); n++) safetyPath = `${base}-${n}`;
    try {
      await onlineCopy(this.dbPath, safetyPath);
    } catch (err) {
      if (!isUnreadableDbError(err)) throw err;
      if (fs.existsSync(safetyPath)) fs.unlinkSync(safetyPath);
      fs.copyFileSync(this.dbPath, safetyPath, fs.constants.COPYFILE_EXCL);
    }
    return safetyPath;
  }

  /** `source` の内容で DB を置き換える。読めない DB は -wal / -shm が無いときだけ rename で置き換える。 */
  private async writeBack(onlineCopy: (from: string, to: string) => Promise<void>, source: string): Promise<void> {
    try {
      await onlineCopy(source, this.dbPath);
      return;
    } catch (err) {
      if (!isUnreadableDbError(err)) throw err;
    }
    if (fs.existsSync(`${this.dbPath}-wal`) || fs.existsSync(`${this.dbPath}-shm`)) {
      throw new OfflineRestoreRequiredError(this.dbPath);
    }
    const replacement = `${this.dbPath}.restore-replace-${randomUUID()}`;
    try {
      fs.copyFileSync(source, replacement);
      fs.renameSync(replacement, this.dbPath);
    } finally {
      if (fs.existsSync(replacement)) fs.unlinkSync(replacement);
    }
  }

  /** 指定世代を形式によらず削除する（保持上限を超えた世代の残留を防ぐ）。 */
  private removeGeneration(generation: number): void {
    for (const p of [this.backupPath(generation), this.uncompressedBackupPath(generation)]) {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  }

  /**
   * 世代 `from` を `to` へ移動する。形式（gzip / 非圧縮）は保ったまま移す。
   * 移動先に別形式が残っていると「どちらが世代 to か」判別できなくなるため先に消す。
   */
  private shiftGeneration(from: number, to: number): void {
    const src = this.existingBackupPath(from);
    if (src === null) return;
    this.removeGeneration(to);
    const dst = src.endsWith('.gz') ? this.backupPath(to) : this.uncompressedBackupPath(to);
    fs.renameSync(src, dst);
  }

  /** 実在する世代ファイル（gzip 優先、無ければ非圧縮）。どちらも無ければ null。 */
  private existingBackupPath(generation: number): string | null {
    const gzPath = this.backupPath(generation);
    if (fs.existsSync(gzPath)) return gzPath;
    const plainPath = this.uncompressedBackupPath(generation);
    return fs.existsSync(plainPath) ? plainPath : null;
  }
}
