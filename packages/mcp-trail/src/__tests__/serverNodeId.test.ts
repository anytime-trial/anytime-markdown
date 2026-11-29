import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as router from '../router';
import { createMcpServer } from '../server';

// 2026-11-29 回帰: repoName 省略時に get_code_dependencies / find_code_path がファイルパスを
// ノード ID へ正規化せず素通ししていた。既定 repo（workspace の basename）で正規化することを固定する。
describe('code-graph ツールの nodeId 正規化（repoName 省略時）', () => {
  let client: Client;
  let routeSpy: jest.SpyInstance;
  const savedRepoEnv = process.env.TRAIL_REPO_NAME;
  const savedWsEnv = process.env.TRAIL_WORKSPACE_PATH;

  beforeEach(async () => {
    delete process.env.TRAIL_REPO_NAME;
    process.env.TRAIL_WORKSPACE_PATH = '/x/anytime-markdown';
    routeSpy = jest.spyOn(router, 'route').mockResolvedValue({ node: {}, incoming: [], outgoing: [] });
    const server = createMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    routeSpy.mockRestore();
    if (savedRepoEnv === undefined) delete process.env.TRAIL_REPO_NAME;
    else process.env.TRAIL_REPO_NAME = savedRepoEnv;
    if (savedWsEnv === undefined) delete process.env.TRAIL_WORKSPACE_PATH;
    else process.env.TRAIL_WORKSPACE_PATH = savedWsEnv;
  });

  test('get_code_dependencies: ファイルパスを <basename>:<拡張子なしパス> へ正規化する', async () => {
    await client.callTool({ name: 'get_code_dependencies', arguments: { nodeId: 'packages/x/src/Foo.ts' } });
    expect(routeSpy).toHaveBeenCalledWith(
      'get_code_dependencies',
      { nodeId: 'anytime-markdown:packages/x/src/Foo' },
      expect.anything(),
    );
  });

  test('get_code_dependencies: 既存のノード ID は変更しない', async () => {
    await client.callTool({ name: 'get_code_dependencies', arguments: { nodeId: 'repo:foo/Bar' } });
    expect(routeSpy).toHaveBeenCalledWith('get_code_dependencies', { nodeId: 'repo:foo/Bar' }, expect.anything());
  });

  test('find_code_path: from / to の両方を既定 repo で正規化する', async () => {
    routeSpy.mockResolvedValue({ found: false, path: [], hops: 0 });
    await client.callTool({ name: 'find_code_path', arguments: { from: 'a/B.ts', to: 'repo:c/D' } });
    expect(routeSpy).toHaveBeenCalledWith(
      'find_code_path',
      { from: 'anytime-markdown:a/B', to: 'repo:c/D' },
      expect.anything(),
    );
  });
});
