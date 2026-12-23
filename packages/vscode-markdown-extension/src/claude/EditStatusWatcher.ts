const STALE_THRESHOLD_MS = 30_000;
const POLL_INTERVAL_MS = 3000;

/** agent-status ワーカーの 1 行のうち、編集状況の判定に使う項目。 */
export interface EditStatusRow {
  readonly sessionId: string;
  readonly editing: boolean;
  readonly file: string;
  /** UTC ISO 8601 */
  readonly updatedAt: string;
}

export interface EditStatusSource {
  queryAll(): Promise<readonly EditStatusRow[]>;
}

export type EditStatusCallback = (editing: boolean, filePath: string) => void;

/**
 * agent-status ワーカーをポーリングし、Claude Code が編集を始めた・終えたファイルを通知する。
 * ワーカーが未起動なら行が無く、何も通知しない（欠落許容）。
 */
export class EditStatusWatcher {
  private readonly callbacks: EditStatusCallback[] = [];
  private readonly pollTimer: ReturnType<typeof setInterval>;
  private lastEditing: boolean | null = null;
  private lastFile: string | null = null;
  private lastTimestamp = '';
  private polling = false;

  constructor(
    private readonly source: EditStatusSource,
    private readonly logError?: (message: string) => void,
  ) {
    void this.handlePoll();
    this.pollTimer = setInterval(() => void this.handlePoll(), POLL_INTERVAL_MS);
  }

  onStatusChange(callback: EditStatusCallback): void {
    this.callbacks.push(callback);
  }

  dispose(): void {
    clearInterval(this.pollTimer);
  }

  private emit(editing: boolean, file: string): void {
    for (const cb of this.callbacks) cb(editing, file);
  }

  private async handlePoll(): Promise<void> {
    // 前回のポーリングが未完了なら多重実行しない（ワーカー接続失敗時のタイムアウト累積を防ぐ）。
    if (this.polling) return;
    this.polling = true;
    try {
      let rows: readonly EditStatusRow[];
      try {
        rows = await this.source.queryAll();
      } catch (err) {
        this.logError?.(`[${new Date().toISOString()}] [ERROR] [agent-status] queryAll failed: ${String(err)}`);
        return;
      }
      this.notify(rows);
    } finally {
      this.polling = false;
    }
  }

  /** 最後に更新されたセッションの状態を通知する。 */
  private notify(rows: readonly EditStatusRow[]): void {
    let latest: EditStatusRow | null = null;
    for (const row of rows) {
      if (row.sessionId && (!latest || row.updatedAt > latest.updatedAt)) latest = row;
    }
    if (!latest) return;

    const isStale = Date.now() - new Date(latest.updatedAt).getTime() > STALE_THRESHOLD_MS;

    // stale 安全網: ワーカーが editing=true のまま更新を止める（ツール中断・PostToolUse 欠落・
    // セッション終了等）と updatedAt が進まず、下の「updatedAt 未更新なら return」より先に
    // stale 判定へ到達できない。stale 化した行はタイムスタンプ更新に依存せず一度だけ false へ
    // 落とす（editing バナーの取りこぼし解除を防ぐ）。
    if (isStale) {
      if (this.lastEditing === true) {
        this.lastEditing = false;
        this.emit(false, this.lastFile ?? latest.file);
        this.lastFile = null;
      }
      return;
    }

    if (latest.updatedAt === this.lastTimestamp) return;
    this.lastTimestamp = latest.updatedAt;

    // file が空の editing=true は Bash の実行で、ファイルの編集ではない。ロックの対象にしない。
    const editing = latest.editing && latest.file !== '';

    // PreToolUse と PostToolUse が連続して同一のポーリングサイクルに合流した場合、
    // editing=false しか観測できない。直前に editing=true があったことを示すため、
    // synthetic な true イベントを先に発火してから false を発火する。
    if (!editing && this.lastEditing !== true && latest.file !== '') {
      this.lastEditing = true;
      this.lastFile = latest.file;
      this.emit(true, latest.file);
    }

    // 編集中のまま別ファイルへ移ったら、先のファイルの解除を先に通知する（しないと先のロックが残る）。
    // SHORTCUT: ロック先を最新行 1 つで追う. ceiling: 別ファイルを編集する 2 セッションが並走すると、最新行が入れ替わるたびにロック先も切り替わる. upgrade: 複数セッションの同時編集をロックで守る要件が出たら、sessionId ごとのロック集合へ移す.
    if (editing && this.lastEditing === true && latest.file !== this.lastFile) {
      this.emit(false, this.lastFile ?? latest.file);
      this.lastEditing = false;
      this.lastFile = null;
    }

    if (editing === this.lastEditing) return;
    this.lastEditing = editing;
    const file = editing ? latest.file : this.lastFile ?? latest.file;
    this.lastFile = editing ? latest.file : null;
    this.emit(editing, file);
  }
}
