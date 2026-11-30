import { fromTrailGraph } from '../fromTrailGraph';
import type { CaravanDbConnection } from '../../../db/connection/types';
it('does not upsert test File entities or their Package/File edges', () => {
  const node = (id: string, isTest?: true) => ({ id, label: id, repo: 'repo', package: id, fileType: 'code', isTest });
  const run = jest.fn();
  const db = { prepare: () => ({ get: () => ({ graph_json: JSON.stringify({
    nodes: [node('prod'), node('test', true)], edges: [{ source: 'test', target: 'prod' }],
  }) }), free: jest.fn() }), run } as unknown as CaravanDbConnection;
  const stats = fromTrailGraph({ db, repoName: 'repo', recordedAt: '2026-11-29', logger: { info: jest.fn(), error: jest.fn() } });
  expect(stats).toMatchObject({ files_upserted: 1, packages_upserted: 1, edges_inserted: 1 });
  expect(run).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(run.mock.calls)).not.toContain('test');
});
