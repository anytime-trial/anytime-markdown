import type { Editor } from "@anytime-markdown/markdown-core";
import type { Transaction } from "@anytime-markdown/markdown-pm/state";

import { setContentFromHost } from "../extensions/hostContentReplace";
import { REVIEW_MODE_ALLOW_META } from "../extensions/reviewModeExtension";
import { SECTION_LOCK_ALLOW_META, setContentBypassingSectionLock } from "../extensions/sectionLockPlugin";
import { getEditorStorage } from "../types";
import { buildAnnotationKey } from "../types/imageAnnotation";
import type { InlineComment } from "./commentHelpers";
import { preprocessMarkdown } from "./frontmatterHelpers";

interface ApplyResult {
  frontmatter: string | null;
  comments: Map<string, InlineComment>;
  body: string;
}

/** エディタ storage に末尾改行の有無を記録するキー */
const TRAILING_NEWLINE_KEY = "trailingNewline";

/** エディタの storage に末尾改行フラグを設定する */
export function setTrailingNewline(editor: Editor, value: boolean): void {
  getEditorStorage(editor)[TRAILING_NEWLINE_KEY] = { value };
}

/** エディタに記録された末尾改行フラグを取得する */
export function getTrailingNewline(editor: Editor): boolean {
  return (getEditorStorage(editor)[TRAILING_NEWLINE_KEY] as { value?: boolean } | undefined)?.value === true;
}

/** 本文の外に持つデータ。Markdown では本文の後ろや画像の直後のコメントとして保存する。 */
interface EditorDataBlocks {
  comments: Map<string, InlineComment>;
  imageAnnotations?: Map<string, string> | null;
  gifSettings?: Map<string, string> | null;
}

interface ApplyOptions {
  /**
   * ホスト起点の差し替え（VS Code からの外部変更の反映・Undo/Redo・Git History）。
   * レビューモードとセクションロックを通し、update を発行しない。
   * ディスクの内容を表示へ写す経路なので、ユーザーの編集として保存に回さない。
   */
  fromHost?: boolean;
  /**
   * 初回の読み込み。fromHost と同じ扱いに加えて、元に戻す履歴へ積まない。
   * 初回の本文は履歴に無いので、復元だけを積むと「元に戻す」で注釈が消える。
   */
  initialLoad?: boolean;
}

/** 復元のトランザクションをどう扱うか。 */
interface RestoreMode {
  fromHost: boolean;
  skipHistory: boolean;
}

function toRestoreMode(options: ApplyOptions): RestoreMode {
  const initialLoad = options.initialLoad === true;
  return { fromHost: options.fromHost === true || initialLoad, skipHistory: initialLoad };
}

function prepareRestore(tr: Transaction, mode: RestoreMode): Transaction {
  if (mode.skipHistory) tr.setMeta("addToHistory", false);
  return mode.fromHost ? markFromHost(tr) : tr;
}

/** ホスト起点のトランザクションに付ける meta。{@link setContentFromHost} と同じ扱いにする。 */
function markFromHost(tr: Transaction): Transaction {
  return tr
    .setMeta(SECTION_LOCK_ALLOW_META, true)
    .setMeta(REVIEW_MODE_ALLOW_META, true)
    .setMeta("preventUpdate", true);
}

/** 画像ノードへ注釈を戻す。キーは保存時と同じ「通し番号 + src」。 */
function restoreImageAnnotations(
  editor: Editor,
  imageAnnotations: Map<string, string> | null | undefined,
  mode: RestoreMode,
): void {
  if (!imageAnnotations || imageAnnotations.size === 0) return;
  const { tr } = editor.state;
  let imgIndex = 0;
  let restored = false;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "image") return;
    const data = imageAnnotations.get(buildAnnotationKey(imgIndex, (node.attrs.src as string) ?? ""));
    if (data) {
      // 属性だけを変えるので、位置はずれない。
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, annotations: data });
      restored = true;
    }
    imgIndex++;
  });
  if (restored) editor.view.dispatch(prepareRestore(tr, mode));
}

/**
 * GIF 設定を戻す。tiptap-markdown は ![](*.gif) を image ノードとして読むため、
 * 設定のある image ノードを gifBlock ノードへ置き換える。
 */
function restoreGifSettings(
  editor: Editor,
  gifSettings: Map<string, string> | null | undefined,
  mode: RestoreMode,
): void {
  if (!gifSettings || gifSettings.size === 0) return;
  const gifBlockType = editor.schema.nodes.gifBlock;
  if (!gifBlockType) return;
  const { tr } = editor.state;
  let offset = 0;
  let restored = false;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "image" && node.type.name !== "gifBlock") return;
    const src = (node.attrs.src as string) ?? "";
    const data = gifSettings.get(src);
    if (!data) return;
    const adjustedPos = pos + offset;
    const newNode = gifBlockType.create({ src, alt: node.attrs.alt ?? "", gifSettings: data });
    tr.replaceWith(adjustedPos, adjustedPos + node.nodeSize, newNode);
    offset += newNode.nodeSize - node.nodeSize;
    restored = true;
  });
  if (restored) editor.view.dispatch(prepareRestore(tr, mode));
}

/**
 * 本文を入れた後のエディタへ、本文の外に持つデータを戻す。
 * Why not: 本文の差し替えと分けて各所に書かない。戻し忘れた経路では、コメントは古いまま残り、
 * 画像注釈と GIF 設定は消えて、次の保存でファイルからも失われる。
 */
export function restoreEditorDataBlocks(editor: Editor, data: EditorDataBlocks, options: ApplyOptions = {}): void {
  const mode = toRestoreMode(options);
  // 空の Map でも呼ぶ。外部変更でコメントが無くなった時に、古いコメントを残さない。
  if (typeof editor.commands.initComments === "function") {
    if (mode.fromHost) {
      editor
        .chain()
        .setMeta(SECTION_LOCK_ALLOW_META, true)
        .setMeta(REVIEW_MODE_ALLOW_META, true)
        .initComments(data.comments)
        .run();
    } else {
      editor.commands.initComments(data.comments);
    }
  }
  restoreImageAnnotations(editor, data.imageAnnotations, mode);
  restoreGifSettings(editor, data.gifSettings, mode);
}

/**
 * Markdown テキストを前処理してエディタに適用する共通関数。
 * preprocessMarkdown → setContent → 本文の外に持つデータの復元を一括実行する。
 */
export function applyMarkdownToEditor(editor: Editor, text: string, options: ApplyOptions = {}): ApplyResult {
  // 元テキストの末尾改行を記録（getMarkdownFromEditor で復元するため）
  setTrailingNewline(editor, text.endsWith("\n"));
  const { frontmatter, comments, body, imageAnnotations, gifSettings } = preprocessMarkdown(text);
  if (options.fromHost === true) {
    setContentFromHost(editor, body, { emitUpdate: false });
  } else {
    setContentBypassingSectionLock(editor, body);
  }
  restoreEditorDataBlocks(editor, { comments, imageAnnotations, gifSettings }, options);
  return { frontmatter, comments, body };
}
