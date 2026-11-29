/**
 * FR-04（mcp-trail 要件定義書）: 取得系の応答に元データの時点（最終取込日時）を含める。
 *
 * 取込はスコープ別に進むため、ツールが依存するスコープのうち最も古い時点を返す。
 * 新しいスコープの時点を返すと、古いデータを新しいものとして読ませてしまう。
 */
import { ingestErrorsFromRows, oldestIngest, type PipelineStateRow } from '../../src/retrieve/incomplete';

function row(scope: string, last: string, status = 'idle', error = ''): PipelineStateRow {
  return { scope, status, last_processed_at: last, error_detail: error };
}

describe('oldestIngest', () => {
  const rows = [
    row('code_incremental', '2026-09-30T02:39:50.833Z'),
    row('review_session_incremental', '2026-11-27T04:23:54.445Z'),
    row('review_incremental', ''),
    row('bug_history_incremental', '2026-11-23T09:12:18.000Z'),
  ];

  it('依存スコープのうち最も古い時点とそのスコープ名を返す', () => {
    expect(oldestIngest(rows, ['review_session_incremental', 'bug_history_incremental', 'code_incremental'])).toEqual({
      asOf: '2026-09-30T02:39:50.833Z',
      asOfSource: 'code_incremental',
    });
  });

  it('一度も処理していない（空の）スコープは比較から外す', () => {
    expect(oldestIngest(rows, ['review_incremental', 'review_session_incremental'])).toEqual({
      asOf: '2026-11-27T04:23:54.445Z',
      asOfSource: 'review_session_incremental',
    });
  });

  it('依存スコープに時点が 1 つも無ければ null', () => {
    expect(oldestIngest(rows, ['review_incremental', 'spec_incremental'])).toBeNull();
  });

  it('ミリ秒の有無が混ざっても時刻として比べる', () => {
    const mixed = [row('a', '2026-11-01T00:00:00Z'), row('b', '2026-10-31T23:59:59.999Z')];
    expect(oldestIngest(mixed, ['a', 'b'])?.asOfSource).toBe('b');
  });
});

describe('ingestErrorsFromRows', () => {
  it('error / quarantine のスコープだけを、指定スコープに絞って理由にする', () => {
    const rows = [
      row('review_incremental', '2026-11-01T00:00:00.000Z', 'error', 'boom'),
      row('code_incremental', '2026-11-02T00:00:00.000Z', 'quarantine', 'bad file'),
      row('spec_incremental', '2026-11-03T00:00:00.000Z', 'idle'),
    ];
    expect(ingestErrorsFromRows(rows, ['review_incremental', 'spec_incremental'])).toEqual([
      {
        kind: 'ingest_error',
        scope: 'review_incremental',
        status: 'error',
        last_processed_at: '2026-11-01T00:00:00.000Z',
        detail: 'boom',
      },
    ]);
  });

  it('スコープを指定しなければ全スコープを対象にする', () => {
    const rows = [row('a', '', 'error', 'x'), row('b', '', 'quarantine', 'y')];
    expect(ingestErrorsFromRows(rows).map((r) => r.kind === 'ingest_error' && r.scope)).toEqual(['a', 'b']);
  });
});
