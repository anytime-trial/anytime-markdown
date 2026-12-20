import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { TrailDatabase } from '@anytime-markdown/trail-db';

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import { sumDailyTokensFromJsonl } from '../dailyTokensFromJsonl';

const SID_A = '11111111-1111-4111-8111-111111111111';
const SID_B = '22222222-2222-4222-8222-222222222222';

interface Usage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheCreation?: number;
}

function assistant(uuid: string, sessionId: string, timestamp: string, u: Usage, requestId?: string): string {
  return JSON.stringify({
    type: 'assistant',
    uuid,
    requestId,
    sessionId,
    timestamp,
    cwd: '/repo',
    message: {
      role: 'assistant',
      model: 'claude-sonnet-4-6',
      content: [{ type: 'text', text: 'ok' }],
      usage: {
        input_tokens: u.input ?? 0,
        output_tokens: u.output ?? 0,
        cache_read_input_tokens: u.cacheRead ?? 0,
        cache_creation_input_tokens: u.cacheCreation ?? 0,
      },
    },
  });
}

function user(uuid: string, sessionId: string, timestamp: string): string {
  return JSON.stringify({
    type: 'user', uuid, sessionId, timestamp, cwd: '/repo', message: { role: 'user', content: 'hi' },
  });
}

describe('sumDailyTokensFromJsonl', () => {
  let projectsDir: string;
  let logger: ReturnType<typeof makeMockLogger>;

  beforeEach(() => {
    projectsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-tokens-'));
    logger = makeMockLogger();
  });
  afterEach(() => { fs.rmSync(projectsDir, { recursive: true, force: true }); });

  function write(relative: string, lines: string[]): string {
    const file = path.join(projectsDir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    return file;
  }
  const NOON_MS = Date.parse('2026-03-10T03:00:00.000Z'); // JST 12:00
  const NOON = new Date(NOON_MS).toISOString();
  const sum = (nowMs = NOON_MS) => sumDailyTokensFromJsonl({ projectsDir, nowMs, logger });

  it('当日の応答の input + output を合計し、キャッシュは数えない', () => {
    write(`p/${SID_A}.jsonl`, [
      user('u1', SID_A, NOON),
      assistant('a1', SID_A, NOON, { input: 10, output: 5, cacheRead: 90_000, cacheCreation: 4_000 }),
      assistant('a2', SID_A, NOON, { input: 20, output: 7, cacheRead: 95_000 }),
    ]);
    expect(sum()).toBe(42);
  });

  it('日付の境界は JST で、前日の応答は同じファイルにあっても数えない', () => {
    const nowMs = Date.parse('2026-03-10T15:30:00.000Z'); // JST 3/11 00:30
    const file = write(`p/${SID_A}.jsonl`, [
      assistant('a1', SID_A, '2026-03-10T14:59:59.000Z', { input: 1000 }),
      assistant('a2', SID_A, '2026-03-10T15:00:00.000Z', { input: 3 }),
    ]);
    fs.utimesSync(file, nowMs / 1000, nowMs / 1000);
    expect(sum(nowMs)).toBe(3);
  });

  it('再開などで別ファイルへ複製された同じ応答は 1 回だけ数える', () => {
    write(`p/${SID_A}.jsonl`, [assistant('a1', SID_A, NOON, { input: 10 })]);
    write(`p/${SID_B}.jsonl`, [assistant('a1', SID_B, NOON, { input: 10 }), assistant('b1', SID_B, NOON, { input: 1 })]);
    expect(sum()).toBe(11);
  });

  it('複数行に分かれた 1 回の応答は 1 回だけ数える', () => {
    write(`p/${SID_A}.jsonl`, [
      assistant('a1', SID_A, NOON, { input: 10, output: 5 }, 'r1'),
      assistant('a2', SID_A, NOON, { input: 10, output: 5 }, 'r1'),
      assistant('a3', SID_A, NOON, { input: 1, output: 1 }, 'r2'),
    ]);
    expect(sum()).toBe(17);
  });

  it('壊れた行は飛ばし、projects が無ければ 0 を返して警告を残す', () => {
    write(`p/${SID_A}.jsonl`, ['{"type":"assistant", broken', assistant('a1', SID_A, NOON, { input: 9 })]);
    expect(sum()).toBe(9);
    expect(sumDailyTokensFromJsonl({ projectsDir: path.join(projectsDir, 'none'), nowMs: NOON_MS, logger })).toBe(0);
    expect(logger.warn).toHaveBeenCalled();
  });

  describe('DB へ取り込んだ場合との一致', () => {
    let db: TrailDatabase;
    beforeEach(async () => { db = await createTestTrailDatabase(); });
    afterEach(() => db.close());

    it('サブエージェントと usage の欠損した応答を含めて、getDailyTokensToday と同じ値になる', () => {
      const now = new Date().toISOString();
      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const main = write(`p/${SID_A}.jsonl`, [
        assistant('a0', SID_A, yesterday, { input: 5000, output: 5000 }),
        user('u1', SID_A, now),
        assistant('a1', SID_A, now, { input: 100, output: 50, cacheRead: 80_000 }),
        assistant('a2', SID_A, now, {}),
        assistant('b1', SID_A, now, { input: 40, output: 9 }, 'r1'),
        assistant('b2', SID_A, now, { input: 40, output: 9 }, 'r1'),
        JSON.stringify({ ...JSON.parse(assistant('m1', SID_A, now, { input: 700 })), isMeta: true }),
        assistant('a3', SID_A, now, { input: 30, output: 21, cacheCreation: 500 }),
      ]);
      const sub = write(`p/${SID_A}/subagents/agent-x.jsonl`, [
        assistant('s1', SID_A, now, { input: 400, output: 60 }),
      ]);
      // 取込の対象外: UUID でない名前のファイルと、本体の無いセッションの subagents
      write('p/notes.jsonl', [assistant('n1', SID_B, now, { input: 999 })]);
      write(`p/${SID_B}/subagents/agent-y.jsonl`, [assistant('o1', SID_B, now, { input: 999 })]);

      db.importSession(main, 'repo');
      db.importSession(sub, 'repo', true);

      expect(db.getDailyTokensToday()).toBeGreaterThan(0);
      // DB は SQLite の現在時刻で当日を決めるため、ここだけ実時刻で比べる
      expect(sum(Date.now())).toBe(db.getDailyTokensToday());
    });
  });
});
