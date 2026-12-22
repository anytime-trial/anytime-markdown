import { resolveJudgmentLogCitations } from '../resolveJudgmentLogCitations';

// 判断ログの引用の解決（mcp-trail の DCT-3・DCT-9 と同じ判定）

const DOCTRINE = '/d/spec/92.doctrine/p.ja.md';
const files: Record<string, string> = {
  [DOCTRINE]: '## 章\n\n### DCT-1\n\n本文は  逐語\nの引用\n- 承認: canon\n\n### DCT-2\n\n下書き\n',
  '/w/CLAUDE.md': '規約の文',
  '/w/other.md': '別文書',
};
const reader = (p: string): string | null => files[p] ?? null;

describe('resolveJudgmentLogCitations', () => {
  it('条項の承認行・明文規約・その他を区別する', () => {
    const out = resolveJudgmentLogCitations(
      [
        { path: DOCTRINE, section: 'DCT-1', quote: '本文は 逐語 の引用' },
        { path: DOCTRINE, section: 'DCT-2', quote: '下書き' },
        { path: '/w/CLAUDE.md', section: '1', quote: '規約の文' },
        { path: '/w/other.md', section: '1', quote: '別文書' },
      ],
      reader,
    );
    expect(out.map((c) => [c.resolved, c.approval])).toEqual([
      [true, 'canon'],
      [true, 'draft'],
      [true, 'canon_by_document'],
      [true, 'unknown'],
    ]);
  });

  it('文書が無い・引用が一致しないものは未解決', () => {
    const out = resolveJudgmentLogCitations(
      [
        { path: '/none.md', section: '1', quote: 'x' },
        { path: '/w/other.md', section: '1', quote: '無い文' },
      ],
      reader,
    );
    expect(out.map((c) => [c.resolved, c.reason])).toEqual([
      [false, 'file_not_found'],
      [false, 'quote_not_found'],
    ]);
  });
});
