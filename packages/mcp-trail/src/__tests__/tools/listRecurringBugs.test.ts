import { handleListRecurringBugs } from '../../tools/listRecurringBugs';

// resolveCaravanDbPath は実ファイルの存在を検査する（不在なら throw）。ここでは
// openCaravanBookDb をモックしているため、パス解決も併せてモックする。
jest.mock('../../dbPath', () => ({
  ...jest.requireActual('../../dbPath'),
  resolveCaravanDbPath: () => '/tmp/mcp-trail-test/caravan-book.db',
}));

jest.mock('@anytime-markdown/trail-caravan-book/query', () => ({
  noopLogger: { info: () => {}, error: () => {}, warn: () => {} },
  truncationReasons: jest.requireActual('@anytime-markdown/trail-caravan-book/query').truncationReasons,
  DEFAULT_RECURRING_BUGS_LIMIT: 20,
  openCaravanBookDb: jest.fn().mockResolvedValue({
    db: {},
    close: jest.fn(),
  }),
  listRecurringBugs: jest.fn().mockReturnValue([
    {
      grouping: 'file_path',
      grouping_value: 'src/foo.ts',
      bug_count: 2,
      bugs: [
        { bug_fix_id: 'bf-1', commit_sha: 'sha1', subject: 'fix regression', committed_at: '2026-04-01T00:00:00.000Z' },
        { bug_fix_id: 'bf-2', commit_sha: 'sha2', subject: 'fix regression again', committed_at: '2026-04-10T00:00:00.000Z' },
      ],
    },
  ]),
}));

describe('handleListRecurringBugs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('calls listRecurringBugs with correct input', async () => {
    const { listRecurringBugs: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    const result = await handleListRecurringBugs({ file_path: 'src/foo.ts', windowDays: 90, minCount: 2 });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      file_path: 'src/foo.ts',
      windowDays: 90,
      minCount: 2,
    }));
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.grouping).toBe('file_path');
    expect(result.incomplete).toBeUndefined();
  });

  test('passes package filter through', async () => {
    const { listRecurringBugs: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListRecurringBugs({ package: 'web-app' });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({ package: 'web-app' }));
  });

  test('絞り込み条件なしは空を返さず例外にする（K9・FR-23）', async () => {
    const { listRecurringBugs: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await expect(handleListRecurringBugs({})).rejects.toThrow(/requires one of package, file_path or caused_by_entity_id/);
    expect(mockFn).not.toHaveBeenCalled();
  });

  test('bugs を limit で切ったら truncated_by_limit を申告する（K9・FR-21）', async () => {
    const { listRecurringBugs: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');
    mockFn.mockReturnValueOnce([
      { grouping: 'package', grouping_value: 'web-app', bug_count: 5, bugs: [{ bug_fix_id: 'bf-1' }, { bug_fix_id: 'bf-2' }] },
    ]);

    const result = await handleListRecurringBugs({ package: 'web-app', limit: 2 });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({ limit: 2 }));
    expect(result.incomplete).toEqual([{ kind: 'truncated_by_limit', unit: 'bug_fixes', returned: 2, total: 5 }]);
  });

  test('closes db handle after call', async () => {
    const { openCaravanBookDb } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListRecurringBugs({ package: 'web-app' });

    const handle = await openCaravanBookDb.mock.results[0].value;
    expect(handle.close).toHaveBeenCalledTimes(1);
  });
});
