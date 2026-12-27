import type { Editor } from "@anytime-markdown/markdown-core";

import { REVIEW_MODE_ALLOW_META } from "./reviewModeExtension";
import { SECTION_LOCK_ALLOW_META } from "./sectionLockPlugin";

/**
 * ホスト起点（VS Code 拡張からの外部変更反映・メニュー Undo/Redo・Git History）の本文差し替え。
 *
 * セクションロックとレビューモードはどちらもユーザー起点の編集を止める仕組みで、ディスク上の
 * 内容を表示へ反映する経路まで止めると、表示がファイルと食い違ったまま気付けなくなる。
 * そのため両方の通過 meta を付ける。ユーザー操作の延長（スラッシュコマンドのパース退避等）は
 * レビューモードで止まるべきなので、こちらでなく `setContentBypassingSectionLock` を使う。
 */
export function setContentFromHost(
  editor: Editor,
  content: Parameters<Editor["commands"]["setContent"]>[0],
  options?: Parameters<Editor["commands"]["setContent"]>[1],
): void {
  allowHostChange(editor.chain()).setContent(content, options).run();
}

/**
 * ホスト起点の変更に、セクションロックとレビューモードを通す meta を付ける。
 * Why not: 呼び出し側で meta を並べない。通すべき仕組みが増えた時に 1 か所だけ直し忘れると、
 * 本文は反映されるのに、続く復元（画像注釈・GIF 設定）だけが拒否される。
 */
export function allowHostChange<T extends { setMeta(key: string, value: unknown): T }>(target: T): T {
  return target.setMeta(SECTION_LOCK_ALLOW_META, true).setMeta(REVIEW_MODE_ALLOW_META, true);
}
