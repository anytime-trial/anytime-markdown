/**
 * カスタムエディタの webview と TextDocument の同期判定（vscode 非依存）。
 *
 * 自分の変更と外部の変更を、時刻の窓ではなく版番号と内容で見分ける。時刻の窓は、
 * 窓の中に入った外部変更を取りこぼし（自分の保存直後の外部変更が届かない）、
 * 窓の外に出た自分の変更を外部変更と取り違える（開いた直後の編集が捨てられる）。
 *
 * - 版番号: webview へ本文を送るたびに進める。webview は受け取った版を変更に添えて返し、
 *   古い版の上で作られた変更は捨てる。
 * - 同期点: webview へ送った時、または webview の変更を反映した時の文書の全文。反映時点の
 *   文書が同期点と違えば、その間に外部変更が入ったので上書きしない。
 * - 操作由来: webview はユーザー操作の後の変更にだけ userEdit を付ける。操作の無い変更は
 *   読込時の正規化なので文書へ書かない。
 *
 * 比較は改行コードをそろえて行う。VS Code は文書の改行コードに合わせて挿入文を変換する。
 */

/** webview から届いた変更。 */
export interface WebviewContent {
  readonly content: string;
  /** 変更の元になった、webview が最後に受け取った版。 */
  readonly baseRevision: number;
  /** ユーザー操作の後の変更か。 */
  readonly userEdit: boolean;
}

export type ReceiveDecision =
  | { readonly kind: 'schedule' }
  | { readonly kind: 'normalization'; readonly first: boolean }
  | { readonly kind: 'stale' }
  | { readonly kind: 'unchanged' };

export type ApplyDecision =
  | { readonly kind: 'apply'; readonly content: string }
  | { readonly kind: 'conflict'; readonly content: string }
  | { readonly kind: 'noop' };

/** synced: webview は既にこの内容を持つ（自分の反映・送信済みの内容への読み直し）。 */
export type DocumentChangeOrigin = 'synced' | 'external';

/** ウォッチャーの通知が遅れても自分の保存と分かるように覚えておく保存の数。 */
const RECENT_SAVES_LIMIT = 8;

function sameText(a: string, b: string): boolean {
  return a === b || a.replaceAll('\r\n', '\n') === b.replaceAll('\r\n', '\n');
}

export class EditorSyncState {
  private revision = 0;
  /** 最後に webview と一致させた時の文書の全文。 */
  private syncedDocText: string | null = null;
  private pending: string | null = null;
  /** 反映中の全文。反映による変更通知を自分の変更として扱うために持つ。 */
  private applying: string | null = null;
  /** 最後に webview へ送った本文。文書の全文と違うのはディスクの内容を送った時。 */
  private sentContent: string | null = null;
  private normalizationSeen = false;
  /** 最近保存した全文（改行コードは LF にそろえる）。古いものから捨てる。 */
  private readonly recentSaves: string[] = [];

  /**
   * webview へ本文を送ったことを記録し、送る版番号を返す。
   * @param docText 送った時点の文書の全文
   * @param sentContent 送った本文。ディスクから読んだ内容を送った時だけ渡す（既定は docText）
   */
  markSentToWebview(docText: string, sentContent: string = docText): number {
    this.revision += 1;
    this.syncedDocText = docText;
    this.sentContent = sentContent;
    this.pending = null;
    return this.revision;
  }

  receiveWebviewContent(message: WebviewContent, docText: string): ReceiveDecision {
    if (message.baseRevision !== this.revision) { return { kind: 'stale' }; }
    if (!message.userEdit) {
      const first = !this.normalizationSeen;
      this.normalizationSeen = true;
      return { kind: 'normalization', first };
    }
    if (sameText(message.content, docText)) {
      this.pending = null;
      return { kind: 'unchanged' };
    }
    this.pending = message.content;
    return { kind: 'schedule' };
  }

  /** 保留中の変更を反映せずに取り出す（外部変更との競合をユーザーに選ばせる時に使う）。 */
  takePendingContent(): string | null {
    const content = this.pending;
    this.pending = null;
    return content;
  }

  hasPending(): boolean {
    return this.pending !== null;
  }

  /** 保留中の変更を取り出し、今の文書へ反映してよいかを返す。apply なら反映中として記録する。 */
  takeApply(docText: string): ApplyDecision {
    const content = this.pending;
    if (content === null) { return { kind: 'noop' }; }
    this.pending = null;
    if (this.syncedDocText !== null && !sameText(docText, this.syncedDocText)) {
      return { kind: 'conflict', content };
    }
    if (sameText(content, docText)) { return { kind: 'noop' }; }
    this.applying = content;
    return { kind: 'apply', content };
  }

  /** 競合時にユーザーが上書きを選んだ。今の文書を同期点として受け入れる。 */
  acceptDocument(docText: string): void {
    this.syncedDocText = docText;
  }

  /** 競合の確認中に保留していた変更を戻す（新しい変更が届いていればそちらを優先する）。 */
  requeue(content: string): void {
    this.pending ??= content;
  }

  markApplied(docText: string): void {
    this.applying = null;
    this.syncedDocText = docText;
    this.sentContent = docText;
  }

  markApplyFailed(): void {
    this.applying = null;
  }

  /** 自分が保存した全文を記録する。 */
  markSaved(docText: string): void {
    this.recentSaves.push(docText.replaceAll('\r\n', '\n'));
    if (this.recentSaves.length > RECENT_SAVES_LIMIT) { this.recentSaves.shift(); }
  }

  /** ディスクの内容が最近の自分の保存のどれかと一致するか。 */
  isOwnSave(diskText: string): boolean {
    return this.recentSaves.includes(diskText.replaceAll('\r\n', '\n'));
  }

  classifyDocumentChange(docText: string): DocumentChangeOrigin {
    if (this.applying !== null && sameText(docText, this.applying)) { return 'synced'; }
    if (this.syncedDocText !== null && sameText(docText, this.syncedDocText)) { return 'synced'; }
    if (this.sentContent !== null && sameText(docText, this.sentContent)) {
      // 送信済みのディスクの内容へ文書が読み直された。以後はこの全文を同期点にする
      this.syncedDocText = docText;
      return 'synced';
    }
    return 'external';
  }
}
