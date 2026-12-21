import { findDuplicateUsageRows, tokensPerToolCall, type ResponseUsageRow } from '../responseUsage';

function row(uuid: string, requestId: string | null, over: Partial<ResponseUsageRow> = {}): ResponseUsageRow {
  return {
    uuid, requestId, inputTokens: 1, outputTokens: 10, cacheReadTokens: 100, cacheCreationTokens: 5,
    hasSkill: false, ...over,
  };
}
const duplicates = (...rows: ResponseUsageRow[]) => [...findDuplicateUsageRows(rows)].sort();

describe('findDuplicateUsageRows', () => {
  it('同じ応答の行は最後の 1 行だけを残す', () => {
    expect(duplicates(row('a', 'r1'), row('b', 'r1'), row('c', 'r1'), row('d', 'r2'))).toEqual(['a', 'b']);
  });

  it('requestId の無い行は、それぞれ数える', () => {
    expect(duplicates(row('a', null), row('b', null), row('c', ''), row('d', ''))).toEqual([]);
  });

  it('途中経過の行より、出力の多い確定値の行を残す（順序によらない）', () => {
    const partial = row('partial', 'r1', { outputTokens: 1 });
    const final = row('final', 'r1', { outputTokens: 2491 });
    expect(duplicates(partial, final)).toEqual(['partial']);
    expect(duplicates(final, partial)).toEqual(['partial']);
  });

  it('後から usage が 0 の行が続いても、値を持つ行を残す', () => {
    const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
    expect(duplicates(row('a', 'r1'), row('z', 'r1', zero))).toEqual(['z']);
  });

  it('値が同じなら skill を持つ行を残す', () => {
    expect(duplicates(row('a', 'r1'), row('skill', 'r1', { hasSkill: true }), row('c', 'r1'))).toEqual(['a', 'c']);
  });

  it('同じ uuid の行が繰り返されても、応答の行を全部は除かない', () => {
    expect(duplicates(row('a', 'r1'), row('a', 'r1'))).toEqual([]);
    expect(duplicates(row('a', 'r1'), row('b', 'r1'), row('a', 'r1'))).toEqual(['b']);
  });
});

describe('tokensPerToolCall', () => {
  const message = (uuid: string, requestId: string | null, tokens: number) => ({ uuid, requestId, tokens });

  it('別々の行に分かれた同じ応答の呼び出しで、応答の usage を分け合う', () => {
    const per = tokensPerToolCall(['a', 'b', 'b'], [message('a', 'r1', 300), message('b', 'r1', 300)]);
    expect([...per]).toEqual([['a', 100], ['b', 100]]);
  });

  it('requestId の無い行は、行ごとに割る', () => {
    const per = tokensPerToolCall(['a', 'b', 'b'], [message('a', null, 300), message('b', null, 300)]);
    expect([...per]).toEqual([['a', 300], ['b', 150]]);
  });

  it('途中経過の行があれば、大きいほうの値を応答の usage とする', () => {
    expect(tokensPerToolCall(['a', 'b'], [message('a', 'r1', 2), message('b', 'r1', 100)]).get('a')).toBe(50);
  });

  it('messages に無い uuid は含めない', () => {
    expect(tokensPerToolCall(['x'], []).has('x')).toBe(false);
  });
});
