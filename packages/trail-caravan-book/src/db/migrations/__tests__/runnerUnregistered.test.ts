import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyDestructiveDropSpecSources } from '../041_drop_spec_sources';
import { applyRebuildContentlessFts } from '../042_rebuild_contentless_fts';
import { EXPECTED_MIGRATION_COUNTS, hasFts5, runMigrations } from '../runner';

// 041（設計書の削除）・042（FTS の作り直し）・044（MCP が書いた判断記録の削除）は、拡張の新版を
// リリースするまで MIGRATIONS に登録しない（runner.ts のコメント参照）。登録するときは、このテストを
// 意図して書き換える。043（判断ログの取り込み先）・045（取り込み済みファイルの台帳）・046（承認の材料の列）は追加だけなので先に登録している。

describe('runner: 拡張のリリース待ちの migration', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-unreg-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('041 / 042 / 044 は登録されておらず、最新は 046 で、設計書のテーブルが残る', () => {
    runMigrations(db);
    const versions = (db.exec('SELECT version FROM _migrations ORDER BY version')[0]?.values ?? []).map((r) =>
      Number(r[0]),
    );
    expect(versions).not.toContain(41);
    expect(versions).not.toContain(42);
    expect(versions).not.toContain(44);
    expect(Math.max(...versions)).toBe(46);
    // 41・42・44 が欠番なので、件数は最新の版より 3 少ない
    expect(EXPECTED_MIGRATION_COUNTS[1]).toBe(43);
    expect(db.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'caravan_spec_documents'`)[0]?.values ?? []).toHaveLength(1);
  });

  it('43 を当てた DB に後から 41 → 42 を当てられる（登録後の起動を模す）', () => {
    runMigrations(db);
    db.run(`INSERT INTO caravan_judgment_log_entries
              (task_id, session_id, entry_at, label, body, source_path, line_no, created_at)
            VALUES ('TASK-20261221-x', 's', '2026-12-21T00:00:00.000Z', '決定', 'b', '/l.md', 1, '2026-12-21T00:00:00.000Z')`);
    applyDestructiveDropSpecSources(db);
    if (hasFts5(db)) applyRebuildContentlessFts(db);
    expect(db.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'caravan_spec_documents'`)[0]?.values ?? []).toHaveLength(0);
    expect(db.exec('SELECT COUNT(*) FROM caravan_judgment_log_entries')[0]?.values).toEqual([[1]]);
  });
});
