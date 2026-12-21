import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { CREATE_INSTRUCTION_SESSIONS, CREATE_INSTRUCTIONS } from '@anytime-markdown/trail-activity';

import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../src/db/migrations/runner';
import { CaravanDbSession } from '../../src/service/CaravanDbSession';

// CaravanDbSession.runJudgmentLog: 判断ログの置き場所の解決と scope 結果（spec 31.trail/24 FR-JL-1）

const S1 = '11111111-1111-4111-8111-111111111111';
const ENV = 'MEMORY_CORE_JUDGMENT_LOG_DIR';

let tmp: string;
let db: BetterSqlite3CaravanDb;
let savedEnv: string | undefined;

function writeLog(docsRoot: string, task: string): void {
  const dir = path.join(docsRoot, 'records', 'tasks', task);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'log.md'), `## 2026-12-21 12:11 判断ログ\n\nセッション ID: ${S1}\n\n- 目的: ${task}\n`);
}

function session(overrides: { docsRoot?: string; gitRoot: string }): CaravanDbSession {
  return new CaravanDbSession({
    memDb: { db, save: () => {}, close: () => {} } as unknown as ConstructorParameters<typeof CaravanDbSession>[0]['memDb'],
    logger: { info: () => {}, error: () => {} },
    ...overrides,
  });
}

function instructionIds(): string[] {
  return (db.exec('SELECT id FROM caravan_instructions ORDER BY id')[0]?.values ?? []).map((r) => String(r[0]));
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-judgment-log-'));
  db = BetterSqlite3CaravanDb.openInCaravan();
  runMigrations(db);
  db.execMany(CREATE_INSTRUCTIONS);
  db.execMany(CREATE_INSTRUCTION_SESSIONS);
  savedEnv = process.env[ENV];
  delete process.env[ENV];
});

afterEach(() => {
  if (savedEnv === undefined) delete process.env[ENV];
  else process.env[ENV] = savedEnv;
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('CaravanDbSession.runJudgmentLog', () => {
  it('lep.json の docsRoot 配下の records/tasks を取り込む', async () => {
    const docsRoot = path.join(tmp, 'docs-a');
    writeLog(docsRoot, 'TASK-20261221-a');
    const result = await session({ docsRoot, gitRoot: path.join(tmp, 'repo') }).runJudgmentLog();
    expect(result).toMatchObject({ scope: 'judgment_log_incremental', status: 'success', itemsProcessed: 1 });
    expect(instructionIds()).toEqual(['TASK-20261221-a']);
  });

  it('docsRoot が未設定なら <gitRoot>/CLAUDE.md の docsRoot 行を使う', async () => {
    const gitRoot = path.join(tmp, 'repo');
    fs.mkdirSync(gitRoot, { recursive: true });
    fs.writeFileSync(path.join(gitRoot, 'CLAUDE.md'), '# x\n\n- docsRoot: ../docs-b\n');
    writeLog(path.join(tmp, 'docs-b'), 'TASK-20261221-b');
    await session({ gitRoot }).runJudgmentLog();
    expect(instructionIds()).toEqual(['TASK-20261221-b']);
  });

  it('置き場所が無ければ partial を返し、throw しない', async () => {
    const result = await session({ gitRoot: path.join(tmp, 'none') }).runJudgmentLog();
    expect(result.status).toBe('partial');
  });
});
