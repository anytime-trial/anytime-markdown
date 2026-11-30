import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';

import { FileBackupManager } from '../FileBackupManager';
import { copySqliteDbOnline } from '../sqliteOnlineCopy';

// 相互レビュー（2026-11-30）で合意した復元の境界条件。
describe('FileBackupManager.restoreFromBackup（onlineCopy の境界条件）', () => {
  let dir: string;
  let dbPath: string;
  const onlineCopy = (from: string, to: string): Promise<void> =>
    copySqliteDbOnline(from, to, { busyRetries: 2, busyRetryDelayMs: 10 });

  const writeDb = (p: string, rows: number): void => {
    const db = new Database(p);
    db.pragma('journal_mode = WAL');
    db.exec('CREATE TABLE IF NOT EXISTS t(x)');
    db.exec('DELETE FROM t');
    const ins = db.prepare('INSERT INTO t VALUES (?)');
    for (let i = 0; i < rows; i++) ins.run(i);
    db.close();
  };
  const count = (p: string): number => {
    const db = new Database(p, { readonly: true });
    try {
      return (db.prepare('SELECT count(*) AS n FROM t').get() as { n: number }).n;
    } finally {
      db.close();
    }
  };
  const snapshot = (dest: string): void => {
    const c = new Database(dbPath, { readonly: true });
    try {
      c.prepare('VACUUM INTO ?').run(dest);
    } finally {
      c.close();
    }
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-backup-online-edge-'));
    dbPath = path.join(dir, 'x.db');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('書き戻し先が書込ロック中なら、成功扱いにせず reject する', async () => {
    writeDb(dbPath, 1);
    const mgr = new FileBackupManager(dbPath, 1, 0, undefined, { snapshot, onlineCopy });
    mgr.maybeRotate();
    writeDb(dbPath, 4);

    const locker = new Database(dbPath);
    locker.exec('BEGIN IMMEDIATE');
    try {
      await expect(mgr.restoreFromBackup(1)).rejects.toThrow(/busy|locked/i);
    } finally {
      locker.exec('ROLLBACK');
      locker.close();
    }
    expect(count(dbPath)).toBe(4);
  });

  it('同じ DB への復元を並行に呼んでも、中間ファイルが衝突せず、両方とも完了する', async () => {
    writeDb(dbPath, 1);
    const mgr = new FileBackupManager(dbPath, 2, 0, undefined, { snapshot, onlineCopy, latchPerInstance: false });
    mgr.maybeRotate(); // 1 行 → 後で .bak.2
    writeDb(dbPath, 2);
    mgr.maybeRotate(); // 2 行 → .bak.1
    writeDb(dbPath, 5);

    const results = await Promise.all([mgr.restoreFromBackup(1), mgr.restoreFromBackup(2)]);

    expect(results.map((r) => r.restoredFrom)).toEqual([`${dbPath}.bak.1.gz`, `${dbPath}.bak.2.gz`]);
    expect(count(dbPath)).toBe(1); // 呼び出し順に直列化され、後の世代 2 が最後に書き戻される
    expect(fs.readdirSync(dir).filter((f) => f.includes('restore-src'))).toEqual([]);
  });

  it('SQLite で開けない DB（ヘッダ破損）でも、-wal/-shm が無ければ安全コピーを取って復元する', async () => {
    writeDb(dbPath, 3);
    const mgr = new FileBackupManager(dbPath, 1, 0, undefined, { snapshot, onlineCopy });
    mgr.maybeRotate();
    const fd = fs.openSync(dbPath, 'r+');
    fs.writeSync(fd, Buffer.alloc(100, 0xff), 0, 100, 0); // ヘッダを壊す
    fs.closeSync(fd);
    for (const s of ['-wal', '-shm']) fs.rmSync(`${dbPath}${s}`, { force: true });

    const result = await mgr.restoreFromBackup(1);

    expect(count(dbPath)).toBe(3);
    expect(result.safetyCopy).not.toBeNull();
    expect(fs.readFileSync(result.safetyCopy as string).subarray(0, 100)).toEqual(Buffer.alloc(100, 0xff));
  });

  it('SQLite で開けない DB に -shm が残っていれば、開いているプロセスがありうるので reject し、DB に触れない', async () => {
    writeDb(dbPath, 3);
    const mgr = new FileBackupManager(dbPath, 1, 0, undefined, { snapshot, onlineCopy });
    mgr.maybeRotate();
    const fd = fs.openSync(dbPath, 'r+');
    fs.writeSync(fd, Buffer.alloc(100, 0xff), 0, 100, 0);
    fs.closeSync(fd);
    fs.writeFileSync(`${dbPath}-shm`, Buffer.alloc(32768));
    const before = fs.readFileSync(dbPath);

    await expect(mgr.restoreFromBackup(1)).rejects.toThrow(/-shm|stop/i);
    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
  });
});
