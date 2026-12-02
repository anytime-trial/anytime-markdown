import { parseDoctrineClauses, readDoctrineCatalog } from '../../doctrine/doctrineCatalog';
import { deriveTargetPackages, selectLatestRuns } from '../../doctrine/verificationEvidence';
import { resolveAcceptanceTarget } from '../../tools/getAcceptanceReview';

it('条項境界・承認・主張を読み、承認行のない見出しを除く', () => {
  expect(parseDoctrineClauses('/d/a.ja.md', '### A\n- 承認: canon（確認済み）\n- 主張: claim\n#### detail\ntext\n### skip\ntext\n## end\n- 承認: canon\n### B\n- 承認: canonical\n')).toEqual([
    { docPath: '/d/a.ja.md', section: 'A', approval: 'canon', claim: 'claim' },
    { docPath: '/d/a.ja.md', section: 'B', approval: 'draft', claim: null },
  ]);
});
it('ファイル名順に読み引用判断 ID を結ぶ', () => {
  const result = readDoctrineCatalog('/w', [{ id: 7, citations: [{ docPath: '/d/spec/92.doctrine/a.ja.md', section: 'A', quote: '承認: draft' }] }], {
    readFile: (p: string) => p.endsWith('CLAUDE.md') ? '- docsRoot: /d' : '### A\n- 承認: draft',
    listFiles: () => ['z.ja.md', 'a.ja.md', 'index.en.md'],
  });
  expect(result.clauses.map(c => [c.docPath, c.citedBy])).toEqual([
    ['/d/spec/92.doctrine/a.ja.md', [7]], ['/d/spec/92.doctrine/z.ja.md', []],
  ]);
});
it('パッケージは重複なしの昇順、取得不可の差分は対象なし', () => {
  const files = ['packages/z/src/a', 'README.md', 'packages/a/b', 'packages/z/c'].map((path) => ({ path, insertions: 1, deletions: 0 }));
  expect(deriveTargetPackages({ available: true, files })).toEqual(['a', 'z']);
  expect(deriveTargetPackages({ available: false, files })).toEqual([]);
});
it('package と kind ごとに最新を選び dirty/pass と head/clean/pass を区別する', () => {
  const row = { package: 'a', kind: 'unit', status: 'pass' as const, commit_hash: 'parent', tree_state: 'dirty' as const, started_at: '2026-01-01', command: 'test' };
  const runs = selectLatestRuns([row, { ...row, started_at: '2026-01-02', commit_hash: 'head', tree_state: 'clean' }, { ...row, kind: 'build' }], 'head');
  expect(runs.find(r => r.kind === 'unit')).toMatchObject({ atHead: true, verifiedAtHead: true });
  expect(runs.find(r => r.kind === 'build')).toMatchObject({ atHead: false, verifiedAtHead: false });
});
it.each(['branch', 'base_ref', 'head_ref'])('commit と %s は衝突する', key => {
  expect(() => resolveAcceptanceTarget({ commit: 'abc', [key]: 'x' })).toThrow(new RegExp(`commit.*${key}`));
});
it('branch と head_ref は衝突し、既定と単体コミットの範囲を解決する', () => {
  expect(() => resolveAcceptanceTarget({ branch: 'topic', head_ref: 'HEAD' })).toThrow(/branch.*head_ref/);
  expect(resolveAcceptanceTarget({ commit: 'abc' })).toMatchObject({ baseRef: 'abc^', headRef: 'abc', target: { kind: 'commit', value: 'abc' } });
  expect(resolveAcceptanceTarget({ branch: 'topic' })).toMatchObject({ baseRef: 'develop', headRef: 'topic' });
  expect(resolveAcceptanceTarget({})).toMatchObject({ baseRef: 'develop', headRef: 'HEAD' });
});

it('docsRoot 未解決と読取例外を区別して詳細を通知する', () => {
  const onError = jest.fn();
  expect(readDoctrineCatalog('/w', [], { readFile: () => 'no root', listFiles: () => [] }, onError).reason).toBe('docs_root_unresolved');
  expect(onError).not.toHaveBeenCalled();
  const error = new Error('denied');
  expect(readDoctrineCatalog('/w', [], { readFile: () => { throw error; }, listFiles: () => [] }, onError).reason).toBe('read_failed');
  expect(onError).toHaveBeenCalledWith(error);
});

// レビュー指摘（K6 マージ前）のリグレッション
describe('レビュー指摘の再発防止', () => {
  it.each([
    { commit: '--output=x' },
    { branch: '-b' },
    { base_ref: '--output=x' },
    { head_ref: '-p' },
  ])('`-` で始まる ref %j をオプションとして git へ渡さず拒否する', (input) => {
    expect(() => resolveAcceptanceTarget(input)).toThrow(/must not start with "-"/);
  });

  it('引用の section が見出しと違っても、逐語引用が条項本文にあれば citedBy に結ぶ', () => {
    const body = '### 決定論ロジックを優先する\n- 承認: canon\n- 主張: 定常運用は決定論判定で構成する。\n### 別の条項\n- 承認: draft\n- 主張: 別';
    const result = readDoctrineCatalog(
      '/w',
      [
        {
          id: 9,
          citations: [
            {
              docPath: '/d/spec/92.doctrine/a.ja.md',
              section: '原則 > 決定論（2026-08-02 承認）',
              quote: '  定常運用は決定論判定で構成する。\n',
            },
          ],
        },
      ],
      {
        readFile: (p: string) => (p.endsWith('CLAUDE.md') ? '- docsRoot: /d' : body),
        listFiles: () => ['a.ja.md'],
      },
    );
    expect(result.clauses.map((c) => [c.section, c.citedBy])).toEqual([
      ['決定論ロジックを優先する', [9]],
      ['別の条項', []],
    ]);
  });

  it('同時刻の記録は先に渡された行（ORDER BY id DESC の新しい方）を残す', () => {
    const row = { package: 'a', kind: 'unit', status: 'fail' as const, commit_hash: 'h', tree_state: 'clean' as const, started_at: '2026-01-01T00:00:00Z', command: 'newer' };
    const runs = selectLatestRuns([row, { ...row, status: 'pass', command: 'older' }], 'h');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ command: 'newer', verifiedAtHead: false });
  });
});
