import { preserveFormatting } from '../utils/preserveFormatting';

/** フロントマターのロック情報（`lockedSections`）の部分。無ければ空文字。 */
function lockedSectionsBlock(text: string): string {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1] ?? '';
  return /^lockedSections:.*(?:\r?\n[ \t-].*)*/m.exec(frontmatter)?.[0] ?? '';
}

function withTrailingNewline(text: string): string {
  return text === '' || text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * 自動整形がオフの時に、webview の編集から整形による差分を除く。
 *
 * webview へ送った本文（元の表記）と、それを読み込んだエディタの書き出し結果（整形だけが入った本文）を
 * 控え、編集後の本文と合成する。控えが無い時と版が違う時は、編集後の本文をそのまま返す。
 */
export class FormattingBaseline {
  private revision = 0;
  private original: string | null = null;
  private baseline: string | null = null;

  /** webview へ本文を送った。 */
  reset(revision: number, sentContent: string): void {
    this.revision = revision;
    this.original = sentContent;
    this.baseline = null;
  }

  /**
   * エディタが本文を読み込んだ直後の書き出し結果を控える。
   * @param source エディタが読み込んだ本文。ホストが送った本文と違う時（ソースモードでの編集後や
   *   エディタの作り直し）だけ渡す。それまでの編集を、元の表記の側へ移す
   */
  setBaseline(content: string, revision: number, source?: string): void {
    if (revision !== this.revision || this.original === null) { return; }
    if (source !== undefined && this.baseline !== null) {
      this.original = preserveFormatting(this.original, this.baseline, withTrailingNewline(source));
    }
    this.baseline = withTrailingNewline(content);
  }

  /** 編集後の本文から、文書へ書く本文を決める。 */
  resolveEdit(edited: string, revision: number, format: boolean): string {
    if (revision !== this.revision || this.original === null || this.baseline === null) { return edited; }
    // ロックのハッシュは整形後の本文から作られる。元の表記を残すと、ロックした節が改変と判定される
    const lockChanged = lockedSectionsBlock(edited) !== lockedSectionsBlock(this.baseline);
    if (format || lockChanged) {
      // 整形した本文を一度書いたら、それより前の表記へは戻さない
      this.original = null;
      return edited;
    }
    return preserveFormatting(this.original, this.baseline, edited);
  }
}
