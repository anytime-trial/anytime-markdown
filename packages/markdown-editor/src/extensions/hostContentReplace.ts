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
  editor
    .chain()
    .setMeta(SECTION_LOCK_ALLOW_META, true)
    .setMeta(REVIEW_MODE_ALLOW_META, true)
    .setContent(content, options)
    .run();
}
