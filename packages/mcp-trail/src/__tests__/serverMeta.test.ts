/**
 * K2（mcp-trail 要件 FR-04・FR-23 / AC-07）: server 層を通った R2・R3 の応答に meta が付き、
 * R1・R4・R5 の応答は変わらないことを、MCP クライアントから呼んで確かめる。
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { openBetterSqlite3 } from '../internal/loadBetterSqlite3';
import * as router from '../router';
import * as searchTool from '../tools/searchCaravanBook';
import * as bugHistoryTool from '../tools/getBugHistory';
import { createMcpServer } from '../server';

const GRAPH_AT = '2026-09-30T02:39:50.811Z';
const BUG_AT = '2026-11-23T09:12:18.000Z';

let ws: string;
let client: Client;
const savedWsEnv = process.env.TRAIL_WORKSPACE_PATH;
const savedRepoEnv = process.env.TRAIL_REPO_NAME;

function seedDbs(): void {
  const dir = path.join(ws, '.anytime', 'trail', 'db');
  fs.mkdirSync(dir, { recursive: true });
  const activity = openBetterSqlite3(path.join(dir, 'activity.db'), { readonly: false });
  activity.exec(`
    CREATE TABLE activity_repos (repo_id INTEGER PRIMARY KEY, repo_name TEXT NOT NULL);
    CREATE TABLE activity_current_code_graphs (repo_id INTEGER PRIMARY KEY, graph_json TEXT NOT NULL, generated_at TEXT, updated_at TEXT);
    INSERT INTO activity_repos VALUES (1, 'repo-a');
    INSERT INTO activity_current_code_graphs VALUES (1, '{}', '${GRAPH_AT}', '${GRAPH_AT}');
  `);
  activity.close();
  const caravan = openBetterSqlite3(path.join(dir, 'caravan-book.db'), { readonly: false });
  caravan.exec(`
    CREATE TABLE caravan_pipeline_state (scope TEXT PRIMARY KEY, status TEXT, last_processed_at TEXT, error_detail TEXT);
    INSERT INTO caravan_pipeline_state VALUES ('bug_history_incremental', 'idle', '${BUG_AT}', '');
  `);
  caravan.close();
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const res = await client.callTool({ name, arguments: args });
  const content = res.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0].text) as Record<string, unknown>;
}

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-server-meta-'));
  seedDbs();
  process.env.TRAIL_WORKSPACE_PATH = ws;
  process.env.TRAIL_REPO_NAME = 'repo-a';
  const server = createMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  jest.restoreAllMocks();
  fs.rmSync(ws, { recursive: true, force: true });
  if (savedWsEnv === undefined) delete process.env.TRAIL_WORKSPACE_PATH;
  else process.env.TRAIL_WORKSPACE_PATH = savedWsEnv;
  if (savedRepoEnv === undefined) delete process.env.TRAIL_REPO_NAME;
  else process.env.TRAIL_REPO_NAME = savedRepoEnv;
});

describe('R3: 解析の時点を meta に載せる', () => {
  it('オブジェクト応答は既存のキーを残して meta を足す', async () => {
    jest.spyOn(router, 'route').mockResolvedValue({ model: { elements: [] } });
    const body = await call('get_c4_model');
    expect(body).toEqual({ model: { elements: [] }, meta: { asOf: GRAPH_AT, asOfSource: 'code_graph' } });
  });

  it('配列応答は { items, meta } になる', async () => {
    jest.spyOn(router, 'route').mockResolvedValue({ model: { elements: [{ id: 'e1', type: 'system', name: 'E' }] } });
    const body = await call('list_elements');
    expect(body).toEqual({
      items: [{ id: 'e1', type: 'system', name: 'E' }],
      meta: { asOf: GRAPH_AT, asOfSource: 'code_graph' },
    });
  });
});

describe('R2: 取込の時点を meta に載せ、incomplete を meta へ寄せる', () => {
  it('配列応答の get_bug_history は { items, meta } になり、依存スコープの時点が付く', async () => {
    jest.spyOn(bugHistoryTool, 'handleGetBugHistory').mockResolvedValue({ items: [] });
    const body = await call('get_bug_history', { workspacePath: ws });
    expect(body).toEqual({ items: [], meta: { asOf: BUG_AT, asOfSource: 'bug_history_incremental' } });
  });

  it('meta は本体より先に読む: 本体の取得中に取込が進んでも、asOf は本体が読んだ時点より新しくならない', async () => {
    jest.spyOn(bugHistoryTool, 'handleGetBugHistory').mockImplementation(async () => {
      const db = openBetterSqlite3(path.join(ws, '.anytime', 'trail', 'db', 'caravan-book.db'), { readonly: false });
      db.prepare("UPDATE caravan_pipeline_state SET last_processed_at = '2026-11-29T23:00:00.000Z' WHERE scope = 'bug_history_incremental'").run();
      db.close();
      return { items: [] };
    });
    const body = await call('get_bug_history', { workspacePath: ws });
    expect(body['meta']).toEqual({ asOf: BUG_AT, asOfSource: 'bug_history_incremental' });
  });

  it('上限で打ち切った R2 の応答は、meta.incomplete に truncated_by_limit が載る（AC-11）', async () => {
    const truncated = { kind: 'truncated_by_limit', unit: 'bug_fixes', returned: 1, total: 4 } as const;
    jest.spyOn(bugHistoryTool, 'handleGetBugHistory').mockResolvedValue({ items: [], incomplete: [truncated] });
    const body = await call('get_bug_history', { workspacePath: ws, limit: 1 });
    expect(body).toEqual({
      items: [],
      meta: { asOf: BUG_AT, asOfSource: 'bug_history_incremental', incomplete: [truncated] },
    });
  });

  it('search_caravan_book の incomplete はトップレベルから meta.incomplete へ移る', async () => {
    const other = { kind: 'section_failed', sections: ['cochange'], detail: 'boom' };
    jest.spyOn(searchTool, 'handleSearchCaravanBook').mockResolvedValue({
      matched: false,
      detail: 'compact',
      entities: [],
      edges: [],
      episodes: [],
      incomplete: [other],
    } as unknown as Awaited<ReturnType<typeof searchTool.handleSearchCaravanBook>>);
    const body = await call('search_caravan_book', { query: 'x', workspacePath: ws });
    expect(body).not.toHaveProperty('incomplete');
    expect(body['meta']).toEqual(expect.objectContaining({ asOf: BUG_AT, incomplete: [other] }));
  });
});

describe('R5: 対象外のツールは応答を変えない', () => {
  it('get_analyze_status の応答に meta を足さない', async () => {
    jest.spyOn(router, 'route').mockResolvedValue({ running: false });
    const body = await call('get_analyze_status');
    expect(body).toEqual({ running: false });
  });
});
