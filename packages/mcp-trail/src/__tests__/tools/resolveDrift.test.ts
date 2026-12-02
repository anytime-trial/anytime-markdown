import { handleResolveDrift } from '../../tools/resolveDrift';

// resolveCaravanDbPath は実ファイルの存在を検査する（不在なら throw）。ここでは
// openCaravanBookDb をモックしているため、パス解決も併せてモックする。
jest.mock('../../dbPath', () => ({
  ...jest.requireActual('../../dbPath'),
  resolveCaravanDbPath: () => '/tmp/mcp-trail-test/caravan-book.db',
}));

jest.mock('@anytime-markdown/trail-caravan-book/query', () => ({
  DRIFT_RESOLUTION_KINDS: ['fixed', 'accepted_deviation'],
  noopLogger: { info: () => {}, error: () => {}, warn: () => {} },
  openCaravanBookDb: jest.fn().mockResolvedValue({
    db: {},
    close: jest.fn(),
  }),
  resolveDrift: jest.fn().mockReturnValue({ resolved: true }),
}));

describe('handleResolveDrift', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('calls resolveDrift and returns resolved=true', async () => {
    const { resolveDrift: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    const result = await handleResolveDrift({ event_id: 'ev-1', resolution_note: 'fixed in PR #42', kind: 'fixed' });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      event_id: 'ev-1',
      resolution_note: 'fixed in PR #42',
    }));
    expect(result.resolved).toBe(true);
  });

  test('returns resolved=false when event not found', async () => {
    const { resolveDrift: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');
    mockFn.mockReturnValueOnce({ resolved: false });

    const result = await handleResolveDrift({ event_id: 'nonexistent', resolution_note: 'n/a', kind: 'fixed' });

    expect(result.resolved).toBe(false);
  });

  test('passes optional resolved_at through', async () => {
    const { resolveDrift: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleResolveDrift({
      event_id: 'ev-1',
      resolution_note: 'done',
      kind: 'fixed',
      resolved_at: '2026-05-10T12:00:00.000Z',
    });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      resolved_at: '2026-05-10T12:00:00.000Z',
    }));
  });

  test('closes db handle after call', async () => {
    const { openCaravanBookDb } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleResolveDrift({ event_id: 'ev-1', resolution_note: 'done', kind: 'fixed' });

    const handle = await openCaravanBookDb.mock.results[0].value;
    expect(handle.close).toHaveBeenCalledTimes(1);
  });
});

// FR-50（K8）: 是正と意図的な逸脱を区別する。kind は必須
describe('ResolveDriftInputSchema.kind', () => {
  const { ResolveDriftInputSchema } = jest.requireActual('../../tools/resolveDrift') as typeof import('../../tools/resolveDrift');
  const base = { event_id: 'ev-1', resolution_note: 'n' };

  test('kind を省くと拒否する', () => {
    expect(ResolveDriftInputSchema.safeParse(base).success).toBe(false);
  });

  test('fixed / accepted_deviation だけを受け付ける', () => {
    expect(ResolveDriftInputSchema.safeParse({ ...base, kind: 'accepted_deviation' }).success).toBe(true);
    expect(ResolveDriftInputSchema.safeParse({ ...base, kind: 'ignored' }).success).toBe(false);
  });

  test('kind を resolveDrift へ渡す', async () => {
    const { resolveDrift: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');
    await handleResolveDrift({ ...base, kind: 'accepted_deviation' });
    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({ kind: 'accepted_deviation' }));
  });
});
