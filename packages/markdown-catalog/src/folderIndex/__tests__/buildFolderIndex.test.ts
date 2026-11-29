/**
 * 索引の「関連:」行の整形テスト。
 *
 * 既定型（references）は型名を省いて表示するため、既定型と他の型が混ざると
 * 「part-of → A; B」のように B まで part-of に見える。混在時は全項目に型名を付ける。
 */

import { formatRelated } from '../buildFolderIndex';

describe('formatRelated', () => {
  it('関連が無ければ空文字を返す', () => {
    expect(formatRelated([])).toBe('');
  });

  it('既定型だけなら型名を省く（既存索引の書式を変えない）', () => {
    expect(
      formatRelated([
        { to: 'a.md', type: 'references' },
        { to: 'b.md', type: 'references' },
      ]),
    ).toBe('a.md; b.md');
  });

  it('既定型以外だけなら各項目に型名を付ける', () => {
    expect(
      formatRelated([
        { to: 'a.md', type: 'part-of' },
        { to: 'b.md', type: 'refines' },
      ]),
    ).toBe('part-of → a.md; refines → b.md');
  });

  it('既定型と他の型が混ざるときは既定型にも型名を付け、直前の型に見えないようにする', () => {
    expect(
      formatRelated([
        { to: 'overview.md', type: 'part-of' },
        { to: 'review.md', type: 'references' },
        { to: 'hotl.md', type: 'references' },
      ]),
    ).toBe('part-of → overview.md; references → review.md; references → hotl.md');
  });
});
