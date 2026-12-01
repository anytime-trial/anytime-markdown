/**
 * SEC-03（K8）: 全ツールが tool-irreversibility の分類に沿った注釈を持つことを、MCP クライアントから
 * tools/list で確かめる。
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createMcpServer } from '../server';
import { annotationsFor, applyToolAnnotations, TOOL_ANNOTATIONS } from '../toolAnnotations';

async function listTools(): Promise<Array<{ name: string; annotations?: Record<string, unknown> }>> {
  const server = createMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}

describe('tool annotations', () => {
  test('登録した全ツールが表にあり、表に余りが無い', async () => {
    const names = (await listTools()).map((t) => t.name).sort();
    expect(names).toEqual(Object.keys(TOOL_ANNOTATIONS).sort());
  });

  test('全ツールが readOnlyHint を持ち、書き込むツールは destructiveHint も持つ', async () => {
    for (const tool of await listTools()) {
      expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
      if (tool.annotations?.readOnlyHint === false) {
        expect(typeof tool.annotations.destructiveHint).toBe('boolean');
      }
    }
  });

  test.each([
    ['get_code_dependencies', { readOnlyHint: true }],
    ['detect_drift', { readOnlyHint: true }],
    ['resolve_drift', { readOnlyHint: false, destructiveHint: false }],
    ['record_plan_snapshot', { readOnlyHint: false, destructiveHint: false }],
    // 検索履歴を書くので読み取りにしない（K8 独立レビュー指摘のリグレッション）
    ['search_caravan_book', { readOnlyHint: false, destructiveHint: false }],
    ['record_doctrine_judgment', { readOnlyHint: false, destructiveHint: true }],
    ['upsert_community_summaries', { readOnlyHint: false, destructiveHint: true }],
    ['analyze_release_code', { readOnlyHint: false, destructiveHint: true }],
    ['list_caravan_communities', { readOnlyHint: false, destructiveHint: true }],
  ])('%s の注釈は分類どおり', async (name, expected) => {
    const tool = (await listTools()).find((t) => t.name === name);
    expect(tool?.annotations).toEqual(expected);
  });

  test('表に無いツールは登録できない', () => {
    const server = new McpServer({ name: 't', version: '0' });
    applyToolAnnotations(server);
    expect(() => server.registerTool('unclassified_tool', { description: 'x' }, async () => ({ content: [] })))
      .toThrow(/TOOL_ANNOTATIONS/);
    expect(() => annotationsFor('unclassified_tool')).toThrow(/SEC-03/);
  });
});
