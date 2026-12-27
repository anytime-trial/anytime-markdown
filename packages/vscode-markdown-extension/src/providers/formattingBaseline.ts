import { createFormattingPreserver } from '../utils/preserveFormatting';

/** フロントマターのロック情報（`lockedSections`）の部分。無ければ空文字。 */
function lockedSectionsBlock(text: string): string {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1] ?? '';
  const lines = frontmatter.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith('lockedSections:'));
  if (start < 0) { return ''; }
  // 次の最上位のキーまで。途中の空行では終わらない
  const length = lines.slice(start + 1).findIndex((line) => /^[^\s-]/.test(line));
  return lines.slice(start, length < 0 ? undefined : start + 1 + length).join('\n').trimEnd();
}

/** 文書へ書く本文の末尾に改行を補う。 */
export function withTrailingNewline(text: string): string {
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
  /** 編集後の本文に元の表記を戻す関数。整形前後の対応は、編集のたびに計算し直さない。 */
  private preserve: ((edited: string) => string | null) | null = null;

  /** webview へ本文を送った。 */
  reset(revision: number, sentContent: string): void {
    this.revision = revision;
    this.original = sentContent;
    this.baseline = null;
    this.preserve = null;
  }

  /**
   * エディタが本文を読み込んだ直後の書き出し結果を控える。
   * @param source エディタが読み込んだ本文。ホストが送った本文と違う時（ソースモードでの編集後や
   *   エディタの作り直し）だけ渡す。それまでの編集を、元の表記の側へ移す
   */
  setBaseline(content: string, revision: number, source?: string): void {
    if (revision !== this.revision || this.original === null) { return; }
    // 編集前にエディタを作り直すと、送った本文がそのまま届く。移す編集は無い
    if (source !== undefined && source !== this.original && this.preserve !== null) {
      const text = withTrailingNewline(source);
      this.original = this.preserve(text) ?? text;
    }
    this.rebase(this.original, withTrailingNewline(content));
  }

  private rebase(original: string, baseline: string): void {
    this.original = original;
    this.baseline = baseline;
    this.preserve = createFormattingPreserver(original, baseline);
  }

  /**
   * 編集後の本文から、文書へ書く本文を決める。
   * @param format 自動整形がオンか
   * @param sourceMode ソースモードでの編集か
   */
  resolveEdit(edited: string, revision: number, format: boolean, sourceMode = false): string {
    if (revision !== this.revision || this.baseline === null || this.preserve === null) { return edited; }
    // ロックのハッシュは整形後の本文から作られる。元の表記を残すと、ロックした節が改変と判定される
    const lockChanged = lockedSectionsBlock(edited) !== lockedSectionsBlock(this.baseline);
    if (format || lockChanged) {
      // 整形した本文を一度書いたら、それより前の表記へは戻さない
      this.rebase(edited, edited);
      return edited;
    }
    const content = this.preserve(edited);
    // 合成できない編集（囲みを打っている途中など）では控えを進めない。合成できる形に戻れば、元の表記も戻る
    if (content === null) { return edited; }
    if (sourceMode) {
      // ソースモードの表記は利用者が書いたもので、整形ではない。基準を進めないと、読み込み直後と
      // 同じ表記へ書き直した時に、編集が無いと見なされて元の表記へ戻る
      this.rebase(content, edited);
    }
    return content;
  }
}
