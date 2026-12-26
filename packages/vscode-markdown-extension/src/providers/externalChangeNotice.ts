/**
 * 「外部で変更されました」の通知の状態（vscode 非依存）。
 *
 * 通知は 1 つだけ出す。表示中に次の外部変更が届いても通知は増やさず、内容だけを差し替える。
 * 通知を出した時点の内容を持ち続けると、「再読込」が後から届いた変更を古い内容へ戻す。
 */
export class ExternalChangeNotice {
  private latest: string | null = null;
  private visible = false;

  /** 外部変更の内容を受け取る。通知を新しく出す必要があれば true を返す。 */
  offer(content: string): boolean {
    this.latest = content;
    if (this.visible) { return false; }
    this.visible = true;
    return true;
  }

  /** 通知が閉じた。表示中に届いた最新の内容を返す。 */
  close(): string | null {
    const content = this.latest;
    this.latest = null;
    this.visible = false;
    return content;
  }
}
