/**
 * webview の本文変更に、元になった版と「ユーザー操作の後か」を添える。
 *
 * ホストは版で古い変更を捨て、ユーザー操作の無い変更（読込時のエディタの正規化）を文書へ書かない。
 * 正規化はユーザー操作なしに起き、ユーザーの編集は必ず操作（キー・ポインタ・貼り付け・ドロップ、
 * またはホスト経由のコメント操作）の後に起きる、という区別に基づく。
 */

/** ユーザー操作と見なす DOM イベント（capture で document に張る）。 */
export const USER_ACTION_EVENTS: readonly string[] = [
  'keydown', 'pointerdown', 'paste', 'cut', 'drop',
  // IME 確定・音声入力・スペル候補の置換は keydown を伴わないことがある
  'beforeinput', 'compositionend',
];

export interface ContentStamp {
  readonly baseRevision: number;
  readonly userEdit: boolean;
}

export interface ContentOrigin {
  /** ホストから本文を受け取った。 */
  onHostContent(revision: unknown): void;
  /** ユーザー操作があった。 */
  onUserAction(): void;
  stamp(): ContentStamp;
}

export function createContentOrigin(): ContentOrigin {
  let revision = 0;
  let userActed = false;
  return {
    onHostContent(next) {
      if (typeof next === 'number') { revision = next; }
      userActed = false;
    },
    onUserAction() {
      userActed = true;
    },
    stamp: () => ({ baseRevision: revision, userEdit: userActed }),
  };
}
