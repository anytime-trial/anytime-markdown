import { handleGetBugHistory } from '../../tools/getBugHistory';

// resolveCaravanDbPath は実ファイルの存在を検査する（不在なら throw）。ここでは
// openCaravanBookDb をモックしているため、パス解決も併せてモックする。
jest.mock('../../dbPath', () => ({
  ...jest.requireActual('../../dbPath'),
  resolveCaravanDbPath: () => '/tmp/mcp-trail-test/caravan-book.db',
}));

jest.mock('@anytime-markdown/trail-caravan-book/query', () => ({
  noopLogger: { info: () => {}, error: () => {}, warn: () => {} },
  openCaravanBookDb: jest.fn().mockResolvedValue({
    db: {},
    close: jest.fn(),
  }),
  truncationReasons: jest.requireActual('@anytime-markdown/trail-caravan-book/query').truncationReasons,
  getBugHistoryPage: jest.fn().mockReturnValue({ items: [
    {
      bug_fix_id: 'bf-1',
      commit_sha: 'sha1',
      package: 'web-app',
      category: 'logic',
      subject: 'fix null pointer',
      committed_at: '2026-04-01T00:00:00.000Z',
      affected_file_paths: ['src/foo.ts'],
      introduced_commit_sha: 'sha0',
      caused_by: [{ entity_id: 'ent-1', display_name: 'FooModule', confidence_label: 'HIGH' }],
    },
  ], total: 1 }),
}));

describe('handleGetBugHistory', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('calls getBugHistory with correct input', async () => {
    const { getBugHistoryPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    const { items: result } = await handleGetBugHistory({ package: 'web-app', limit: 5 });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      package: 'web-app',
      limit: 5,
    }));
    expect(result).toHaveLength(1);
    expect(result[0].bug_fix_id).toBe('bf-1');
  });

  // FR-21・AC-11: 上限で打ち切ったら件数を申告する。打ち切っていなければ incomplete を付けない
  test('総件数が返した件数を上回れば truncated_by_limit を incomplete に載せる', async () => {
    const { getBugHistoryPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');
    mockFn.mockReturnValueOnce({ items: [{ bug_fix_id: 'bf-1' }], total: 5 });

    const res = await handleGetBugHistory({ limit: 1 });

    expect(res.incomplete).toEqual([{ kind: 'truncated_by_limit', unit: 'bug_fixes', returned: 1, total: 5 }]);
  });

  test('打ち切っていなければ incomplete を付けない', async () => {
    const res = await handleGetBugHistory({});
    expect(res).not.toHaveProperty('incomplete');
  });

  test('passes file_path and category filters', async () => {
    const { getBugHistoryPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleGetBugHistory({ file_path: 'src/foo.ts', category: 'logic' });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      file_path: 'src/foo.ts',
      category: 'logic',
    }));
  });

  test('closes db handle after call', async () => {
    const { openCaravanBookDb } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleGetBugHistory({});

    const handle = await openCaravanBookDb.mock.results[0].value;
    expect(handle.close).toHaveBeenCalledTimes(1);
  });
});
