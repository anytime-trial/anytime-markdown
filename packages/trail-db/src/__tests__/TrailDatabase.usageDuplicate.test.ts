import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { TrailDatabase } from '../TrailDatabase';
import { createTestTrailDatabase } from './support/createTestDb';

const SID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date().toISOString();

interface Internals {
  db: {
    run(sql: string, params?: readonly unknown[]): void;
    exec(sql: string): { values: unknown[][] }[];
  };
  rebuildSessionCosts(): void;
  rebuildDailyCounts(): void;
  rebuildSessionStats(): void;
  backfillUsageDuplicate_v1(): void;
  aggregateToolUsageBySession(id: string): readonly { tool: string; count: number; tokens: number }[];
}

/** 1 回の応答を content ブロックごとの行に分けて書く、Claude Code の記録形式。 */
function response(requestId: string, blocks: readonly Record<string, unknown>[], usage: Record<string, number>): string[] {
  return blocks.map((block, i) => JSON.stringify({
    type: 'assistant', uuid: `${requestId}-${i}`, requestId, sessionId: SID, timestamp: NOW, cwd: '/repo',
    message: { role: 'assistant', model: 'claude-sonnet-4-6', content: [block], usage },
  }));
}

const LINES = [
  JSON.stringify({ type: 'user', uuid: 'u1', sessionId: SID, timestamp: NOW, cwd: '/repo', message: { role: 'user', content: 'hi' } }),
  ...response('r1', [
    { type: 'text', text: 'ok' },
    { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a' } },
    { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls' } },
  ], { input_tokens: 100, output_tokens: 200, cache_read_input_tokens: 60_000, cache_creation_input_tokens: 1_000 }),
  ...response('r2', [{ type: 'text', text: 'done' }], {
    input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 61_000, cache_creation_input_tokens: 0,
  }),
];

describe('1 回の応答が複数行に分かれた記録の集計', () => {
  let dir: string;
  let db: TrailDatabase;
  let inner: Internals;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-dup-'));
    const file = path.join(dir, `${SID}.jsonl`);
    fs.writeFileSync(file, `${LINES.join('\n')}\n`);
    db = await createTestTrailDatabase();
    inner = db as unknown as Internals;
    db.importSession(file, 'repo');
  });
  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function expectCountedOnce(): void {
    inner.rebuildSessionCosts();
    inner.rebuildDailyCounts();
    expect(db.getSessionCosts(SID)).toEqual([expect.objectContaining({
      input_tokens: 110, output_tokens: 220, cache_read_tokens: 121_000, cache_creation_tokens: 1_000,
    })]);
    expect(db.getSessionTokens(SID)).toBe(330);
    expect(db.getDailyTokensToday()).toBe(330);
    const totals = db.getAnalytics().totals;
    expect([totals.inputTokens, totals.outputTokens]).toEqual([110, 220]);
    const daily = inner.db.exec("SELECT kind, SUM(input_tokens), SUM(tokens) FROM activity_daily_counts WHERE kind IN ('cost_actual', 'cost_skill', 'model') GROUP BY kind ORDER BY kind");
    expect(daily[0].values).toEqual([['cost_actual', 110, 0], ['cost_skill', 110, 0], ['model', 0, 330]]);
    const from = new Date(Date.parse(NOW) - 60_000).toISOString();
    const to = new Date(Date.parse(NOW) + 60_000).toISOString();
    const [message] = db.getQualityMetricsInputs(from, to, '2025-01-01T00:00:00.000Z', '2025-01-02T00:00:00.000Z').messages;
    expect([message.input_tokens, message.output_tokens, message.cache_read_tokens]).toEqual([110, 220, 121_000]);
    const model = db.getCombinedData('day', 30).modelStats;
    expect(model).toEqual([expect.objectContaining({ count: 4, tokens: 330, tokenTotalTurns: 2, tokenMissingTurns: 0 })]);
  }

  it('usage を応答ごとに 1 回だけ数える', () => {
    expectCountedOnce();
  });

  it('文脈サイズと compact の判定は、行ごとの値から従来どおり求める', () => {
    inner.rebuildSessionStats();
    const row = inner.db.exec('SELECT peak_context_tokens, compact_count, assistant_message_count FROM activity_sessions')[0].values[0];
    expect(row).toEqual([61_100, 0, 4]);
  });

  it('ツール別のトークンは、応答の usage を応答内の呼び出しで分け合う', () => {
    const insert = `INSERT INTO activity_message_tool_calls
      (session_id, message_uuid, turn_index, call_index, tool_name, timestamp) VALUES (?, ?, 1, ?, ?, ?)`;
    inner.db.run('DELETE FROM activity_message_tool_calls');
    inner.db.run(insert, [SID, 'r1-1', 0, 'Read', NOW]);
    inner.db.run(insert, [SID, 'r1-2', 1, 'Bash', NOW]);
    const expected = [{ tool: 'Bash', tokens: 150 }, { tool: 'Read', tokens: 150 }];
    const pick = (rows: readonly { tool: string; tokens: number }[]) =>
      rows.map(({ tool, tokens }) => ({ tool, tokens })).sort((a, b) => a.tool.localeCompare(b.tool));

    expect(pick(inner.aggregateToolUsageBySession(SID))).toEqual(expected);
    expect(pick(db.getCombinedData('day', 30).toolCounts)).toEqual(expected);
    inner.rebuildDailyCounts();
    const daily = inner.db.exec("SELECT key, tokens FROM activity_daily_counts WHERE kind = 'tool' ORDER BY key")[0].values;
    expect(daily).toEqual([['Bash', 150], ['Read', 150]]);
  });

  it('この列が無い版で取り込んだ既存の行も、移行で 1 回だけ数えるようになる', () => {
    inner.db.run('UPDATE activity_messages SET usage_duplicate = 0');
    inner.db.run("DELETE FROM _migrations WHERE key = 'usage_duplicate_backfill_v1'");
    expect(db.getSessionTokens(SID)).toBe(930);
    inner.backfillUsageDuplicate_v1();
    expectCountedOnce();
  });
});
