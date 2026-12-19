
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { attachTrailDbFromHandle } from '../../src/db/attach';
import type { CaravanBookDb } from '../../src/db/connection';
import type { CaravanLogger } from '../../src/logger';
import { CaravanDbSession } from '../../src/service/CaravanDbSession';

const silentLogger: CaravanLogger = { info: () => {}, error: () => {} };

function makeTrailDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  // repo は正規化テーブル側にある（activity_sessions の repo_name 列は Phase H-4 で撤去済み）。
  // ワークスペース限定はこの JOIN を通るので、fixture もその形にしないと経路を検査できない。
  db.run(`CREATE TABLE activity_repos (
    repo_id INTEGER PRIMARY KEY, repo_name TEXT NOT NULL UNIQUE
  ) STRICT`);
  db.run(`CREATE TABLE activity_sessions (
    id TEXT PRIMARY KEY, slug TEXT NOT NULL DEFAULT '',
    repo_id INTEGER REFERENCES activity_repos(repo_id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT 'claude_code'
      CHECK (source IN ('claude_code','codex','gemini','cursor','other'))
  ) STRICT`);
  // レビュー取込が参照する列まで含めた最小 fixture（本番 trail.activity_messages は 37 列）。
  // tool_calls / subagent_type / skill が欠けると parseReviewSessions の SELECT が
  // SQL エラーになり、失敗が catch で握り潰されて経路ごと黙って死ぬ。
  db.run(`CREATE TABLE activity_messages (
    uuid TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES activity_sessions(id) ON DELETE CASCADE,
    type TEXT NOT NULL, timestamp TEXT, text_content TEXT, user_content TEXT,
    tool_calls TEXT, subagent_type TEXT, skill TEXT,
    is_sidechain INTEGER NOT NULL DEFAULT 0
  ) STRICT`);
  return db;
}

async function makeCaravanDb(): Promise<CaravanBookDb> {
  const rawDb = BetterSqlite3CaravanDb.openInCaravan();
  rawDb.run('PRAGMA foreign_keys = ON');
  const { runMigrations } = await import('../../src/db/migrations/runner');
  runMigrations(rawDb);
  return { db: rawDb, save: () => {}, close: () => rawDb.close() };
}

describe('E2E: CaravanDbSession scope methods', () => {
  test('runDrift: empty DB completes without error (LLM-free, pure SQL)', async () => {
    const memDb = await makeCaravanDb();
    const trailDb = makeTrailDb();
    attachTrailDbFromHandle(memDb.db, trailDb);
    const session = new CaravanDbSession({
      memDb,
      logger: silentLogger,
      gitRoot: '/tmp/repo',
    });
    const r = await session.runDrift();
    expect(r.scope).toBe('drift_detection');
    expect(r.status).not.toBe('error');
    trailDb.close();
    memDb.close();
  }, 30000);
});
