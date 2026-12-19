import { handleSearchCaravanBook } from '../../tools/searchCaravanBook';

const mockClose = jest.fn();
const mockSearchCaravanBookFn = jest.fn();
const mockOpenCaravanBookDb = jest.fn();

// resolveCaravanDbPath は実ファイルの存在を検査する（不在なら throw）。ここでは
// openCaravanBookDb をモックしているため、パス解決も併せてモックする。
jest.mock('../../dbPath', () => ({
  ...jest.requireActual('../../dbPath'),
  resolveCaravanDbPath: () => '/tmp/mcp-trail-test/caravan-book.db',
}));

jest.mock('@anytime-markdown/trail-caravan-book/query', () => {
  // shapeSearchResponse / fetchEntityAliases は純粋関数なので実物を通す
  // （モックで固定すると detail 段階開示の配線切れを検知できない）
  const actual = jest.requireActual('@anytime-markdown/trail-caravan-book/query');
  return {
    noopLogger: { info: () => {}, error: () => {}, warn: () => {} },
    openCaravanBookDb: (...args: unknown[]) => mockOpenCaravanBookDb(...args),
    // ツールは 2026-08-09 からハイブリッド経路を呼ぶ（素の searchCaravanBook は不使用）
    hybridSearchCaravanBook: (...args: unknown[]) => mockSearchCaravanBookFn(...args),
    shapeSearchResponse: actual.shapeSearchResponse,
    fetchEntityAliases: actual.fetchEntityAliases,
  };
});

describe('handleSearchCaravanBook', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    mockOpenCaravanBookDb.mockResolvedValue({
      db: {},
      save: jest.fn(),
      close: mockClose,
    });

    mockSearchCaravanBookFn.mockReturnValue({
      entities: [{ id: 'e1', type: 'Tool', display_name: 'Jest', summary: 'A test runner', score: 1, raw_scores: { bm25_rank: 0 }, trust: 'primary' }],
      edges: [],
      episodes: [],
      matched: true,
    });
  });

  test('calls hybridSearchCaravanBook with correct input and returns result', async () => {
    const result = await handleSearchCaravanBook({ query: 'test runner' });

    expect(mockOpenCaravanBookDb).toHaveBeenCalledTimes(1);
    // 解決したパスが open へ渡っているか（配線切れの検知）。件数だけ見ていると、
    // 解決結果を使わない実装へ変わっても気づけない
    expect(mockOpenCaravanBookDb).toHaveBeenCalledWith('/tmp/mcp-trail-test/caravan-book.db');
    expect(mockSearchCaravanBookFn).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          query: 'test runner',
          final_limit: 20,
          bm25_limit: 30,
        }),
      })
    );
    expect(result.entities).toHaveLength(1);
    expect(result.entities[0].id).toBe('e1');
    expect(result.edges).toHaveLength(0);
    expect(result.episodes).toHaveLength(0);
  });

  test('passes all optional input fields through', async () => {
    await handleSearchCaravanBook({
      query: 'dependency',
      entity_types: ['Package'],
      limit: 5,
      hops: 0,
    });

    expect(mockSearchCaravanBookFn).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          query: 'dependency',
          entity_types: ['Package'],
          limit: 5,
          hops: 0,
          final_limit: 5,
          bm25_limit: 30,
        }),
      })
    );
  });

  test('close() は searchCaravanBook 成功時に必ず呼ばれる', async () => {
    await handleSearchCaravanBook({ query: 'test' });

    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  test('detail 既定は compact で応答へ明示され、full は episodes_per_entity=5 を渡す', async () => {
    const compactResult = await handleSearchCaravanBook({ query: 'test' });
    expect(compactResult.detail).toBe('compact');
    expect(mockSearchCaravanBookFn).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ episodes_per_entity: 3 }) })
    );

    // full は aliases 取得のため db.exec を使う
    mockOpenCaravanBookDb.mockResolvedValue({
      db: { exec: jest.fn().mockReturnValue([{ values: [['e1', '["Jest Runner"]']] }]) },
      save: jest.fn(),
      close: mockClose,
    });
    const fullResult = await handleSearchCaravanBook({ query: 'test', detail: 'full' });
    expect(fullResult.detail).toBe('full');
    expect(mockSearchCaravanBookFn).toHaveBeenLastCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ episodes_per_entity: 5 }) })
    );
    expect(fullResult.entities[0].aliases).toEqual(['Jest Runner']);
  });

  test('searchCaravanBook が throw しても close() が呼ばれる', async () => {
    mockSearchCaravanBookFn.mockImplementation(() => { throw new Error('search failed'); });

    await expect(handleSearchCaravanBook({ query: 'error-case' })).rejects.toThrow('search failed');

    expect(mockClose).toHaveBeenCalledTimes(1);
  });
});
