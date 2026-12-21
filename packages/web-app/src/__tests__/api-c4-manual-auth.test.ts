/**
 * @jest-environment node
 */
/**
 * C4 手動編集 API の書き込みには、公開フラグだけでなくサーバー側の認証を要求する（レビュー指摘 #3）。
 * 削除で URL の id をフィルタ文字列へ埋め込まない（レビュー指摘 #4）。
 */
import { NextRequest } from 'next/server';

const mockCreateClient = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }));
jest.mock('../lib/api-helpers', () => ({ resolveRepoId: jest.fn().mockResolvedValue(1) }));
jest.mock('../lib/supabase-env', () => ({
  resolveSupabaseServiceEnv: () => ({ url: 'http://supabase.test', serviceRoleKey: 'service' }),
  resolveSupabaseEnv: () => ({ url: 'http://supabase.test', anonKey: 'anon' }),
}));

const USER = 'editor';
const PASSWORD = 'pa:ss';

beforeAll(() => {
  process.env.NEXT_PUBLIC_SHOW_UNLIMITED = '1';
  process.env.CMS_BASIC_USER = USER;
  process.env.CMS_BASIC_PASSWORD = PASSWORD;
});

beforeEach(() => {
  mockCreateClient.mockReset();
});

function req(method: string, path: string, authorized: boolean, body?: unknown): NextRequest {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (authorized) headers.set('authorization', `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`);
  return new NextRequest(`http://localhost${path}?repoName=r`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe('認証なしの書き込みを拒否する', () => {
  const cases: [string, () => Promise<Response>][] = [
    ['POST manual-elements', async () => (await import('../app/api/c4/manual-elements/route')).POST(req('POST', '/api/c4/manual-elements', false, { type: 'system', name: 'x' }))],
    ['PATCH manual-elements/[id]', async () => (await import('../app/api/c4/manual-elements/[id]/route')).PATCH(req('PATCH', '/api/c4/manual-elements/a', false, { name: 'x' }), ctx('a'))],
    ['DELETE manual-elements/[id]', async () => (await import('../app/api/c4/manual-elements/[id]/route')).DELETE(req('DELETE', '/api/c4/manual-elements/a', false), ctx('a'))],
    ['POST manual-relationships', async () => (await import('../app/api/c4/manual-relationships/route')).POST(req('POST', '/api/c4/manual-relationships', false, { fromId: 'a', toId: 'b' }))],
    ['DELETE manual-relationships/[id]', async () => (await import('../app/api/c4/manual-relationships/[id]/route')).DELETE(req('DELETE', '/api/c4/manual-relationships/a', false), ctx('a'))],
    ['POST manual-groups', async () => (await import('../app/api/c4/manual-groups/route')).POST(req('POST', '/api/c4/manual-groups', false, { memberIds: [] }))],
    ['PATCH manual-groups/[id]', async () => (await import('../app/api/c4/manual-groups/[id]/route')).PATCH(req('PATCH', '/api/c4/manual-groups/a', false, { label: 'x' }), ctx('a'))],
    ['DELETE manual-groups/[id]', async () => (await import('../app/api/c4/manual-groups/[id]/route')).DELETE(req('DELETE', '/api/c4/manual-groups/a', false), ctx('a'))],
  ];

  test.each(cases)('%s は 401 を返し、Supabase に触れない', async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(401);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });
});

describe('DELETE manual-elements/[id] のフィルタ', () => {
  test('id をフィルタ文字列へ埋め込まず、from_id と to_id を個別に照合して消す', async () => {
    const calls: { table: string; filters: [string, string, unknown][] }[] = [];
    mockCreateClient.mockReturnValue({
      from: (table: string) => {
        const entry = { table, filters: [] as [string, string, unknown][] };
        calls.push(entry);
        const builder = {
          delete: () => builder,
          eq: (col: string, val: unknown) => { entry.filters.push(['eq', col, val]); return builder; },
          or: (expr: string) => { entry.filters.push(['or', expr, null]); return builder; },
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        };
        return builder;
      },
    });
    const { DELETE } = await import('../app/api/c4/manual-elements/[id]/route');
    const evil = 'x,rel_id.neq.zzz';
    const res = await DELETE(req('DELETE', `/api/c4/manual-elements/${encodeURIComponent(evil)}`, true), ctx(evil));

    expect(res.status).toBe(204);
    const all = calls.flatMap((c) => c.filters);
    expect(all.some(([kind]) => kind === 'or')).toBe(false);
    const rel = calls.filter((c) => c.table === 'trail_c4_manual_relationships');
    expect(rel.map((c) => c.filters.find(([, col]) => col === 'from_id' || col === 'to_id'))).toEqual([
      ['eq', 'from_id', evil],
      ['eq', 'to_id', evil],
    ]);
  });
});
