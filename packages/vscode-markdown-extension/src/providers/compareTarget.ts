/**
 * 比較モードの右側の出どころ（vscode 非依存）。
 *
 * 右側はファイル（保存先あり）か、コミット等の内容（保存先なし）のどちらか一方。
 * 2 つを別々の変数で持つと、内容で比較を始めた時に前回のファイルが保存先として残り、
 * 右側の保存がそのファイルを上書きする。
 */
export type LineEnding = '\n' | '\r\n';

/**
 * 保存する内容の改行を、ファイルを読み込んだ時の改行コードにそろえる。
 * webview は改行を LF で扱うので、そのまま書くと CRLF のファイルが保存のたびに LF へ変わる。
 */
export function withLineEnding(content: string, eol: LineEnding | null): string {
  if (eol === null) return content;
  return content.replaceAll(/\r\n|\r|\n/g, eol);
}

export class CompareTarget<TUri> {
  private file: TUri | null = null;
  private fileEncoding: string | null = null;
  private fileEol: LineEnding | null = null;
  private pendingContent: string | null = null;

  /**
   * @param encoding 読み込んだ時のエンコーディング。保存で同じものを使うために覚える
   * @param eol 読み込んだ時の改行コード。同じ理由で覚える
   */
  startWithFile(uri: TUri, encoding: string | null = null, eol: LineEnding | null = null): void {
    this.file = uri;
    this.fileEncoding = encoding;
    this.fileEol = eol;
    this.pendingContent = null;
  }

  /** 保存先を持たない内容で比較を始める。内容はパネルの準備後に {@link takePendingContent} で渡す。 */
  startWithContent(content: string): void {
    this.file = null;
    this.fileEncoding = null;
    this.fileEol = null;
    this.pendingContent = content;
  }

  getSaveDestination(): TUri | null {
    return this.file;
  }

  /** 保存先のファイルを読み込んだ時のエンコーディング。分からなければ null。 */
  getSaveEncoding(): string | null {
    return this.fileEncoding;
  }

  /** 保存先のファイルを読み込んだ時の改行コード。分からなければ null。 */
  getSaveEol(): LineEnding | null {
    return this.fileEol;
  }

  takePendingContent(): string | null {
    const content = this.pendingContent;
    this.pendingContent = null;
    return content;
  }

  hasPendingContent(): boolean {
    return this.pendingContent !== null;
  }

  /**
   * 保存先だけを忘れる。比較を終えた時と、右側が別の内容に差し替わった時に呼ぶ。
   * 残すと、右側の保存が、前に比較したファイルを別の内容で上書きする。
   */
  clearSaveDestination(): void {
    this.file = null;
    this.fileEncoding = null;
    this.fileEol = null;
  }

  clear(): void {
    this.file = null;
    this.fileEncoding = null;
    this.fileEol = null;
    this.pendingContent = null;
  }
}

/**
 * 文書ごとの比較先。比較モードはタブごとに持つため、比較先もタブ（文書）ごとに持つ。
 * provider で 1 つを共有すると、別タブで比較を始めた時や、比較していないタブを閉じた時に、
 * 比較中のタブの保存先が書き換わる・消える。
 */
export class CompareTargets<TUri> {
  private readonly targets = new Map<string, CompareTarget<TUri>>();

  /** 文書の比較先を返す。無ければ空の比較先を作る。 */
  for(documentKey: string): CompareTarget<TUri> {
    let target = this.targets.get(documentKey);
    if (!target) {
      target = new CompareTarget<TUri>();
      this.targets.set(documentKey, target);
    }
    return target;
  }

  remove(documentKey: string): void {
    this.targets.delete(documentKey);
  }
}
