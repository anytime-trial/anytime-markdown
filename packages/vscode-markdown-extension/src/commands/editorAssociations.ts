/**
 * `workbench.editorAssociations`（ファイル名のパターン → エディタの viewType）へ、
 * Markdown の関連付けを足した値を作る。vscode に依存しない純粋関数。
 *
 * 利用者の設定を書き換える処理の入力になるため、既存の関連付けは残し、
 * 想定外の形は上書きしない。
 */

/** 既定のエディタにする対象のパターン。package.json の customEditors.selector と揃える。 */
export const MARKDOWN_PATTERNS = ['*.md', '*.markdown'] as const;

export type EditorAssociationsMerge =
  /** 書き込む値がある。replaced は、別のエディタを向いていて置き換えることになる関連付け（元へ戻す案内に使う）。 */
  | { readonly kind: 'update'; readonly value: Record<string, string>; readonly replaced: Record<string, string> }
  /** すでに対象のパターンがすべて viewType を向いている。 */
  | { readonly kind: 'unchanged' }
  /** 現在の値が想定外の形（旧形式の配列など）で、上書きすると利用者の設定を失う。 */
  | { readonly kind: 'unsupported' };

function isStringRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {return false;}
  return Object.values(value).every((v) => typeof v === 'string');
}

/**
 * @param current 利用者（グローバル）の現在の設定値。未設定なら undefined。
 * @param viewType 関連付けるカスタムエディタの viewType。
 */
export function mergeEditorAssociations(current: unknown, viewType: string): EditorAssociationsMerge {
  if (current !== undefined && !isStringRecord(current)) {return { kind: 'unsupported' };}
  const base: Record<string, string> = current ?? {};
  if (MARKDOWN_PATTERNS.every((pattern) => base[pattern] === viewType)) {return { kind: 'unchanged' };}
  const value: Record<string, string> = { ...base };
  const replaced: Record<string, string> = {};
  for (const pattern of MARKDOWN_PATTERNS) {
    const previous = base[pattern];
    if (previous !== undefined && previous !== viewType) {replaced[pattern] = previous;}
    value[pattern] = viewType;
  }
  return { kind: 'update', value, replaced };
}
