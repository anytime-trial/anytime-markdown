import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../src/db/migrations/runner';
import { runJudgmentLogIncremental } from '../../src/pipeline/runJudgmentLogIncremental';

// 新規環境（runner の migration だけを当てた DB）でも、取り込みが導出先のテーブルを作って行を入れる。
// 旧名のテーブル（FlightRecordDatabase が後で改名する）が在る DB では作らずに待つ。

const S1 = '11111111-1111-4111-8111-111111111111';
const TASK = 'TASK-20261221-fresh';
const NOW = '2026-12-22T00:00:00.000Z';

let tmp: string;
let tasksDir: string;
let db: BetterSqlite3CaravanDb;

function rows(sql: string): Record<string, unknown>[] {
  return db.prepare(sql).all() as Record<string, unknown>[];
}

function tableNames(): string[] {
  return rows(`SELECT name FROM sqlite_master WHERE type = 'table'`).map((r) => String(r['name']));
}

function writeLog(): void {
  fs.mkdirSync(path.join(tasksDir, TASK), { recursive: true });
  fs.writeFileSync(
    path.join(tasksDir, TASK, 'log.md'),
    [
      '## 2026-12-21 12:11 判断ログ',
      '',
      `セッション ID: ${S1}（時刻は UTC）`,
      '',
      '- 目的: 新規環境で取り込む',
      '- 承認: 取り込み先（人: 承認）。ok',
      '  - 論点: 既存行 → 削除する',
      '',
    ].join('\n'),
  );
}

function run() {
  return runJudgmentLogIncremental({ db, tasksDir, workspacePath: '/ws/x', now: () => NOW, readDoc: () => null });
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judgment-log-fresh-'));
  tasksDir = path.join(tmp, 'records', 'tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  db = BetterSqlite3CaravanDb.openInCaravan();
  runMigrations(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('runJudgmentLogIncremental（新規環境）', () => {
  it('runner の migration だけの DB でも、承認と論点の行が入る', async () => {
    writeLog();
    const result = await run();

    expect(result).toMatchObject({ status: 'success', items_processed: 1 });
    expect(rows(`SELECT id FROM caravan_instructions`)).toEqual([{ id: TASK }]);
    expect(rows(`SELECT session_id FROM caravan_instruction_sessions`)).toEqual([{ session_id: S1 }]);
    expect(rows(`SELECT subject, human_decision, source_path FROM caravan_doctrine_judgments`)).toEqual([
      { subject: '取り込み先', human_decision: 'approve', source_path: path.join(tasksDir, TASK, 'log.md') },
    ]);
    expect(rows(`SELECT point_text, answer_text FROM caravan_doctrine_point_resolutions`)).toEqual([
      { point_text: '既存行', answer_text: '削除する' },
    ]);
    expect(rows(`SELECT pending_refs FROM caravan_judgment_log_sources`)).toEqual([{ pending_refs: 0 }]);
  });

  it('旧名の判断テーブルが在る DB では新名を作らず、改名を待つ', async () => {
    db.execMany(`CREATE TABLE doctrine_judgments (id INTEGER PRIMARY KEY, session_id TEXT, subject TEXT)`);
    writeLog();
    await run();

    const names = tableNames();
    expect(names).not.toContain('caravan_doctrine_judgments');
    // 子テーブルは親の新名が無い間は作らない（改名後の親を参照させるため）
    expect(names).not.toContain('caravan_doctrine_point_resolutions');
    // 旧名の無いテーブルは作る
    expect(names).toContain('caravan_instructions');
    expect(rows(`SELECT pending_refs FROM caravan_judgment_log_sources`)).toEqual([{ pending_refs: 1 }]);
  });
});
