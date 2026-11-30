import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as zlib from 'node:zlib';

import Database from 'better-sqlite3';

import { backupCaravanBookDbFile } from '../../src/db/backup';

/** marker 表に値を 1 つだけ持つ実 DB を書く（バックアップは SQLite 経由なので本物の DB が要る）。 */
function writeDb(dbPath: string, marker: string): void {
  const db = new Database(dbPath);
  db.exec('CREATE TABLE IF NOT EXISTS marker(v TEXT); DELETE FROM marker;');
  db.prepare('INSERT INTO marker VALUES (?)').run(marker);
  db.close();
}

/** .bak.N.gz を展開して marker の値を読む。 */
function readMarker(bakPath: string, dir: string): string {
  const restored = path.join(dir, `restored-${path.basename(bakPath)}.db`);
  fs.writeFileSync(restored, zlib.gunzipSync(fs.readFileSync(bakPath)));
  const db = new Database(restored, { readonly: true });
  try {
    return String((db.prepare('SELECT v FROM marker').get() as { v: string }).v);
  } finally {
    db.close();
  }
}

describe('backupCaravanBookDbFile', () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memcore-backup-'));
  });
  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // best-effort
    }
  });

  test('first call creates .bak.1.gz from existing db file', () => {
    const dbPath = path.join(tmpDir, 'caravan-book.db');
    writeDb(dbPath, 'fixture');

    const created = backupCaravanBookDbFile(dbPath, { backupIntervalDays: 0 });
    expect(created).toBe(true);

    const bakPath = `${dbPath}.bak.1.gz`;
    expect(fs.existsSync(bakPath)).toBe(true);
    expect(readMarker(bakPath, tmpDir)).toBe('fixture');
  });

  test('second call within interval is a no-op', () => {
    const dbPath = path.join(tmpDir, 'caravan-book.db');
    writeDb(dbPath, 'v1');

    expect(backupCaravanBookDbFile(dbPath, { backupIntervalDays: 1 })).toBe(true);
    // overwrite db; if a 2nd backup ran, we'd see v2 contents in .bak.1.gz
    writeDb(dbPath, 'v2');
    expect(backupCaravanBookDbFile(dbPath, { backupIntervalDays: 1 })).toBe(false);

    expect(readMarker(`${dbPath}.bak.1.gz`, tmpDir)).toBe('v1');
  });

  test('rotates .bak.1.gz → .bak.2.gz when called with new content (interval=0)', () => {
    const dbPath = path.join(tmpDir, 'caravan-book.db');
    writeDb(dbPath, 'gen-A');
    backupCaravanBookDbFile(dbPath, { backupGenerations: 2, backupIntervalDays: 0 });

    writeDb(dbPath, 'gen-B');
    backupCaravanBookDbFile(dbPath, { backupGenerations: 2, backupIntervalDays: 0 });

    expect(readMarker(`${dbPath}.bak.1.gz`, tmpDir)).toBe('gen-B');
    expect(readMarker(`${dbPath}.bak.2.gz`, tmpDir)).toBe('gen-A');
  });

  test('missing db file does not throw and creates no backup', () => {
    const dbPath = path.join(tmpDir, 'nonexistent.db');
    expect(() => backupCaravanBookDbFile(dbPath, { backupIntervalDays: 0 })).not.toThrow();
    expect(fs.existsSync(`${dbPath}.bak.1.gz`)).toBe(false);
  });

  test('backupGenerations <= 0 disables backup', () => {
    const dbPath = path.join(tmpDir, 'caravan-book.db');
    fs.writeFileSync(dbPath, Buffer.from('data'));
    const created = backupCaravanBookDbFile(dbPath, { backupGenerations: 0 });
    expect(created).toBe(false);
    expect(fs.existsSync(`${dbPath}.bak.1.gz`)).toBe(false);
  });
});
