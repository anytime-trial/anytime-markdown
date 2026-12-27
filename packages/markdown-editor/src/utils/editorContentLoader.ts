import type { Editor } from "@anytime-markdown/markdown-core";
import type { Node as PMNode } from "@anytime-markdown/markdown-pm/model";
import type { Transaction } from "@anytime-markdown/markdown-pm/state";

import { allowHostChange, setContentFromHost } from "../extensions/hostContentReplace";
import { setContentBypassingSectionLock } from "../extensions/sectionLockPlugin";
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
   * 保存の購読は transaction で動くので止まらない。下書きを外部の内容に追従させるためで、
   * ホストへの往復は、ホスト側が内容の一致で除く。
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
  /**
   * 本文の差し替えを始めた時刻。復元のトランザクションの時刻をこれにそろえる。
   * 履歴は時刻の近さでまとまるので、解析と描画に時間がかかった文書では、復元だけが別の
   * 履歴になり、「元に戻す」1 回で注釈と GIF 設定だけが外れる。
   */
  contentReplacedAt?: number;
}

function toRestoreMode(options: ApplyOptions, contentReplacedAt?: number): RestoreMode {
  const initialLoad = options.initialLoad === true;
  return { fromHost: options.fromHost === true || initialLoad, skipHistory: initialLoad, contentReplacedAt };
}

function prepareRestore(tr: Transaction, mode: RestoreMode): Transaction {
  if (mode.skipHistory) tr.setMeta("addToHistory", false);
  if (mode.contentReplacedAt !== undefined) tr.setTime(mode.contentReplacedAt);
  return mode.fromHost ? markFromHost(tr) : tr;
}

/** ホスト起点のトランザクションに付ける meta。{@link setContentFromHost} と同じ扱いにする。 */
function markFromHost(tr: Transaction): Transaction {
  return allowHostChange(tr).setMeta("preventUpdate", true);
}

/**
 * GIF 設定を tr に積む。tiptap-markdown は ![](*.gif) を image ノードとして読むため、
 * 設定のある image ノードを gifBlock ノードへ置き換える。
 * @returns 置き換えたノードがあれば true
 */
function addGifSettingsSteps(editor: Editor, tr: Transaction, gifSettings: Map<string, string> | null | undefined): boolean {
  if (!gifSettings || gifSettings.size === 0) return false;
  const gifBlockType = editor.schema.nodes.gifBlock;
  if (!gifBlockType) return false;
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
  return restored;
}

/**
 * 画像の注釈を tr に積む。キーは保存時と同じ「通し番号 + src」。
 * @param doc 注釈を探す文書。GIF 設定を積んだ後なら、その結果（tr.doc）を渡す
 * @returns 注釈を戻したノードがあれば true
 */
function addImageAnnotationSteps(
  doc: PMNode,
  tr: Transaction,
  imageAnnotations: Map<string, string> | null | undefined,
): boolean {
  if (!imageAnnotations || imageAnnotations.size === 0) return false;
  let imgIndex = 0;
  let restored = false;
  doc.descendants((node, pos) => {
    if (node.type.name !== "image") return;
    const data = imageAnnotations.get(buildAnnotationKey(imgIndex, (node.attrs.src as string) ?? ""));
    if (data) {
      // 属性だけを変えるので、位置はずれない。
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, annotations: data });
      restored = true;
    }
    imgIndex++;
  });
  return restored;
}

/**
 * GIF 設定と画像の注釈を、1 つのトランザクションで戻す。
 * Why not: 別々に dispatch しない。履歴は変更範囲が離れると分かれるので、「元に戻す」1 回で
 * 片方だけが外れる。
 */
function restoreNodeData(editor: Editor, data: EditorDataBlocks, mode: RestoreMode): void {
  const { tr } = editor.state;
  // GIF を先に積む。注釈のキーの通し番号は image ノードだけを数える（保存時と同じ）。
  // 設定付きの GIF が image ノードのまま残っていると、後ろの画像の番号がずれて注釈が戻らない。
  const gifRestored = addGifSettingsSteps(editor, tr, data.gifSettings);
  const doc = gifRestored ? tr.doc : editor.state.doc;
  const annotationsRestored = addImageAnnotationSteps(doc, tr, data.imageAnnotations);
  if (gifRestored || annotationsRestored) editor.view.dispatch(prepareRestore(tr, mode));
}

/**
 * 本文を入れた後のエディタへ、本文の外に持つデータを戻す。
 * Why not: 本文の差し替えと分けて各所に書かない。戻し忘れた経路では、コメントは古いまま残り、
 * 画像注釈と GIF 設定は消えて、次の保存でファイルからも失われる。
 */
export function restoreEditorDataBlocks(editor: Editor, data: EditorDataBlocks, options: ApplyOptions = {}): void {
  restoreWithMode(editor, data, toRestoreMode(options));
}

function restoreWithMode(editor: Editor, data: EditorDataBlocks, mode: RestoreMode): void {
  // 空の Map でも呼ぶ。外部変更でコメントが無くなった時に、古いコメントを残さない。
  // 文書を変えないトランザクションなので、ロックとレビューモードは meta 無しで通る。
  // SHORTCUT: コメントの Map は履歴に積まない. ceiling: 外部変更を「元に戻す」と、本文の印は戻るが Map は外部変更後のまま. upgrade: コメントの削除や差し替えを「元に戻す」対象にする時に、逆操作を持つ Step へ変える.
  if (typeof editor.commands.initComments === "function") {
    editor.commands.initComments(data.comments);
  }
  restoreNodeData(editor, data, mode);
}

/**
 * Markdown テキストを前処理してエディタに適用する共通関数。
 * preprocessMarkdown → setContent → 本文の外に持つデータの復元を一括実行する。
 */
export function applyMarkdownToEditor(editor: Editor, text: string, options: ApplyOptions = {}): ApplyResult {
  // 元テキストの末尾改行を記録（getMarkdownFromEditor で復元するため）
  setTrailingNewline(editor, text.endsWith("\n"));
  const { frontmatter, comments, body, imageAnnotations, gifSettings } = preprocessMarkdown(text);
  const data = { comments, imageAnnotations, gifSettings };
  if (options.fromHost === true) {
    const contentReplacedAt = Date.now();
    setContentFromHost(editor, body, { emitUpdate: false });
    restoreWithMode(editor, data, toRestoreMode(options, contentReplacedAt));
  } else {
    setContentBypassingSectionLock(editor, body);
    restoreWithMode(editor, data, toRestoreMode(options));
  }
  return { frontmatter, comments, body };
}
