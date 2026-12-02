/**
 * FR-22（mcp-trail 要件定義書）: 出典の信頼区分 primary / agent / external の写像。
 * 写像表は plan/20261130-mcp-trail-k3-trust.ja.md（2026-11-30 人の判断、doctrine judgment 134）。
 */
import {
  edgeTrust,
  extractedByTrust,
  filterByTrust,
  findingTrust,
  reviewTrust,
  strongestTrust,
  weakestTrust,
} from '../../src/retrieve/trust';

describe('weakestTrust / strongestTrust', () => {
  it('弱い順は external < agent < primary', () => {
    expect(weakestTrust('primary', 'agent')).toBe('agent');
    expect(weakestTrust('agent', 'external', 'primary')).toBe('external');
    expect(strongestTrust(['agent', 'primary', 'external'])).toBe('primary');
  });

  it('材料が無ければ external に倒す（fail-closed）', () => {
    expect(weakestTrust()).toBe('external');
    expect(strongestTrust([])).toBe('external');
  });
});

describe('reviewTrust', () => {
  it.each([
    ['pr_comment', 'octocat', 'external'],
    ['agent', 'qwen3:14b', 'agent'],
    ['session', 'pr-review-toolkit:code-reviewer', 'agent'],
    ['session', '', 'agent'],
    ['review_doc', 'codex', 'external'],
    ['review_doc', 'Claude Code / Codex', 'external'],
    ['review_doc', 'claude+codex', 'external'],
    ['review_doc', 'claude (pr-review-toolkit:code-reviewer)', 'agent'],
    ['review_doc', 'Claude (parity audit, 6 並列サブエージェント + 親検証)', 'agent'],
    ['review_doc', '', 'external'],
    ['review_doc', 'someone', 'external'],
    ['unknown_kind', 'claude', 'external'],
  ] as const)('%s / %s → %s', (kind, reviewer, expected) => {
    expect(reviewTrust(kind, reviewer)).toBe(expected);
  });
});

describe('extractedByTrust / findingTrust', () => {
  it('LLM とエージェントが抽出した指摘は agent、パーサは区分を下げない', () => {
    expect(extractedByTrust('llm:qwen3:14b')).toBe('agent');
    expect(extractedByTrust('agent:review')).toBe('agent');
    expect(extractedByTrust('parser:review_doc')).toBe('primary');
    expect(extractedByTrust('')).toBe('primary');
  });

  it('指摘は親レビューと抽出経路のうち弱いほう', () => {
    expect(findingTrust('external', 'parser:review_doc')).toBe('external');
    expect(findingTrust('agent', 'llm:x')).toBe('agent');
    expect(findingTrust(null, '')).toBe('external');
  });
});

describe('edgeTrust', () => {
  it.each([
    ['code', null, 'primary'],
    ['bug_history', null, 'primary'],
    ['conversation', null, 'agent'],
    ['spec', null, 'agent'],
    ['review', 'agent', 'agent'],
    ['review', 'external', 'external'],
    ['review', null, 'external'],
    ['unknown', null, 'external'],
  ] as const)('%s（親レビュー %s）→ %s', (sourceType, parent, expected) => {
    expect(edgeTrust(sourceType, parent)).toBe(expected);
  });
});

describe('filterByTrust', () => {
  const items = [
    { id: 1, trust: 'primary' as const },
    { id: 2, trust: 'agent' as const },
    { id: 3, trust: 'external' as const },
  ];

  it('指定が無ければ何も除外しない', () => {
    expect(filterByTrust(items, undefined)).toEqual(items);
    expect(filterByTrust(items, [])).toEqual(items);
  });

  it('指定した区分の項目だけを除外する', () => {
    expect(filterByTrust(items, ['external', 'agent']).map((i) => i.id)).toEqual([1]);
  });
});
