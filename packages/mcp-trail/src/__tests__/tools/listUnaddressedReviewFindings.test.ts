import { handleListUnaddressedReviewFindings } from '../../tools/listUnaddressedReviewFindings';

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
  listUnaddressedReviewFindingsPage: jest.fn().mockReturnValue({ items: [
    {
      finding_id: 'rf-1',
      review_id: 'rv-1',
      category: 'logic',
      severity: 'warn',
      finding_text: 'null check missing',
      suggestion_text: 'add guard',
      target_file_path: 'src/foo.ts',
      target_symbol: null,
      recorded_at: '2026-03-01T00:00:00.000Z',
    },
  ], total: 1 }),
}));

describe('handleListUnaddressedReviewFindings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('calls listUnaddressedReviewFindings with correct filters (I21)', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    const { items: result } = await handleListUnaddressedReviewFindings({ severity: 'warn', daysSinceMin: 30 });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warn',
      daysSinceMin: 30,
    }));
    expect(result).toHaveLength(1);
    expect(result[0].finding_id).toBe('rf-1');
  });

  test('passes file_path and category filters', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListUnaddressedReviewFindings({ target_file_path: 'src/foo.ts', category: 'logic' });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      target_file_path: 'src/foo.ts',
      category: 'logic',
    }));
  });

  // P1 (観点キー): checklist_ref フィルタも trail-caravan-book へ素通しされる
  test('passes checklist_ref filter', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListUnaddressedReviewFindings({ checklist_ref: 'none' });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      checklist_ref: 'none',
    }));
  });

  test('closes db handle after call', async () => {
    const { openCaravanBookDb } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListUnaddressedReviewFindings({});

    const handle = await openCaravanBookDb.mock.results[0].value;
    expect(handle.close).toHaveBeenCalledTimes(1);
  });
});
