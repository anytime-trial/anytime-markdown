/**
 * mergeEditorAssociations のテスト（「既定のエディタにする」コマンドの設定値の合成）。
 *
 * 利用者の設定 `workbench.editorAssociations` を書き換えるため、既存の関連付けを落とさないことと、
 * 想定外の形（旧形式の配列など）を上書きしないことを固定する。
 */
import { mergeEditorAssociations } from '../editorAssociations';

const VIEW_TYPE = 'anytimeMarkdown';

describe('mergeEditorAssociations', () => {
  it('未設定なら *.md と *.markdown を足す', () => {
    expect(mergeEditorAssociations(undefined, VIEW_TYPE)).toEqual({
      kind: 'update',
      value: { '*.md': VIEW_TYPE, '*.markdown': VIEW_TYPE },
      replaced: {},
    });
  });

  it('ほかの拡張子の関連付けを残す', () => {
    expect(mergeEditorAssociations({ '*.ipynb': 'jupyter-notebook' }, VIEW_TYPE)).toEqual({
      kind: 'update',
      value: { '*.ipynb': 'jupyter-notebook', '*.md': VIEW_TYPE, '*.markdown': VIEW_TYPE },
      replaced: {},
    });
  });

  // 利用者が元へ戻せるよう、置き換える前の関連付けを返す（通知で案内する）。
  it('別のエディタに向いた *.md を置き換え、置き換える前の値を返す', () => {
    expect(mergeEditorAssociations({ '*.md': 'default' }, VIEW_TYPE)).toEqual({
      kind: 'update',
      value: { '*.md': VIEW_TYPE, '*.markdown': VIEW_TYPE },
      replaced: { '*.md': 'default' },
    });
  });

  it('片方だけすでに向いているとき、その分は置き換えた扱いにしない', () => {
    expect(mergeEditorAssociations({ '*.md': VIEW_TYPE, '*.markdown': 'other.editor' }, VIEW_TYPE)).toEqual({
      kind: 'update',
      value: { '*.md': VIEW_TYPE, '*.markdown': VIEW_TYPE },
      replaced: { '*.markdown': 'other.editor' },
    });
  });

  it('すでに両方が向いていれば何も書かない', () => {
    expect(
      mergeEditorAssociations({ '*.md': VIEW_TYPE, '*.markdown': VIEW_TYPE, '*.txt': 'default' }, VIEW_TYPE),
    ).toEqual({ kind: 'unchanged' });
  });

  it('入力のオブジェクトを書き換えない', () => {
    const current = { '*.md': 'default' };
    mergeEditorAssociations(current, VIEW_TYPE);
    expect(current).toEqual({ '*.md': 'default' });
  });

  it.each([
    ['旧形式の配列', [{ viewType: 'default', filenamePattern: '*.md' }]],
    ['文字列', 'anytimeMarkdown'],
    ['null', null],
    ['値が文字列でないオブジェクト', { '*.md': 1 }],
  ])('想定外の形（%s）は上書きしない', (_label, current) => {
    expect(mergeEditorAssociations(current, VIEW_TYPE)).toEqual({ kind: 'unsupported' });
  });
});
