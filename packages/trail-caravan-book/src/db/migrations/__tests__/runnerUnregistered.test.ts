import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { EXPECTED_MIGRATION_COUNTS, runMigrations } from '../runner';

// 041（設計書の削除）と 042（FTS の作り直し）は、拡張の新版をリリースするまで MIGRATIONS に
// 登録しない（runner.ts のコメント参照）。登録するときは、このテストを意図して書き換える。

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

  it('041 / 042 は登録されておらず、最新は 040 で、設計書のテーブルが残る', () => {
    runMigrations(db);
    const versions = (db.exec('SELECT version FROM _migrations ORDER BY version')[0]?.values ?? []).map((r) =>
      Number(r[0]),
    );
    expect(versions).not.toContain(41);
    expect(versions).not.toContain(42);
    expect(Math.max(...versions)).toBe(40);
    expect(EXPECTED_MIGRATION_COUNTS[1]).toBe(40);
    expect(db.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'caravan_spec_documents'`)[0]?.values ?? []).toHaveLength(1);
  });
});
