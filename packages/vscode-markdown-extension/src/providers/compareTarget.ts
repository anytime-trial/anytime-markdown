/**
 * 比較モードの右側の出どころ（vscode 非依存）。
 *
 * 右側はファイル（保存先あり）か、コミット等の内容（保存先なし）のどちらか一方。
 * 2 つを別々の変数で持つと、内容で比較を始めた時に前回のファイルが保存先として残り、
 * 右側の保存がそのファイルを上書きする。
 */
export class CompareTarget<TUri> {
  private file: TUri | null = null;
  private pendingContent: string | null = null;

  startWithFile(uri: TUri): void {
    this.file = uri;
    this.pendingContent = null;
  }

  /** 保存先を持たない内容で比較を始める。内容はパネルの準備後に {@link takePendingContent} で渡す。 */
  startWithContent(content: string): void {
    this.file = null;
    this.pendingContent = content;
  }

  getSaveDestination(): TUri | null {
    return this.file;
  }

  takePendingContent(): string | null {
    const content = this.pendingContent;
    this.pendingContent = null;
    return content;
  }

  hasPendingContent(): boolean {
    return this.pendingContent !== null;
  }

  clear(): void {
    this.file = null;
    this.pendingContent = null;
  }
}
