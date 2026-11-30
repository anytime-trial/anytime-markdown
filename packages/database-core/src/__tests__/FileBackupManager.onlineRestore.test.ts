import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';

import { FileBackupManager } from '../FileBackupManager';
import { copySqliteDbOnline } from '../sqliteOnlineCopy';

// 復元は、開いている DB を fs で上書きしてはならない。同じプロセスでは POSIX ロックが外れ、
// 別プロセスの接続は旧 -wal を新しい本体へ重ねる。onlineCopy（SQLite のオンライン
// バックアップ API）を渡すと、安全コピーも書き戻しも SQLite の接続を通す。

function openAndCloseInAnotherProcess(dbPath: string): number {
  const modulePath = require.resolve('better-sqlite3');
  const script = `const D=require(${JSON.stringify(modulePath)});const d=new D(${JSON.stringify(dbPath)});process.stdout.write(String(d.prepare('select count(*) n from t').get().n));d.close();`;
  return Number(execFileSync(process.execPath, ['-e', script]).toString());
}

describe('FileBackupManager.restoreFromBackup（onlineCopy 指定）', () => {
  let dir: string;
  let dbPath: string;
  let live: Database.Database;
  const onlineCopy = (from: string, to: string): Promise<void> => copySqliteDbOnline(from, to);
  const snapshot = (dest: string): void => {
    const c = new Database(dbPath, { readonly: true });
    try {
      c.prepare('VACUUM INTO ?').run(dest);
    } finally {
      c.close();
    }
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-backup-online-restore-'));
    dbPath = path.join(dir, 'x.db');
    live = new Database(dbPath);
    live.pragma('journal_mode = WAL');
    live.exec('CREATE TABLE t(x)');
    live.prepare('INSERT INTO t VALUES (1)').run();
  });

  afterEach(() => {
    if (live.open) live.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('開いている DB へ書き戻し、開いたままの接続にも復元内容が見え、-wal を別プロセスに消させない', async () => {
    const mgr = new FileBackupManager(dbPath, 1, 0, undefined, { snapshot, onlineCopy });
    expect(mgr.maybeRotate()).toBe(true); // 1 行の世代
    live.prepare('INSERT INTO t VALUES (2)').run();
    live.prepare('INSERT INTO t VALUES (3)').run();

    const result = await mgr.restoreFromBackup(1);

    expect(live.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 1 });
    expect(openAndCloseInAnotherProcess(dbPath)).toBe(1);
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(true);
    expect(live.pragma('quick_check', { simple: true })).toBe('ok');
    expect(live.pragma('journal_mode', { simple: true })).toBe('wal');

    // 安全コピーは復元前の 3 行を持つ
    const safety = new Database(result.safetyCopy as string, { readonly: true });
    try {
      expect(safety.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 3 });
    } finally {
      safety.close();
    }
    // 中間ファイルを残さない
    expect(fs.readdirSync(dir).filter((f) => f.includes('restore-src'))).toEqual([]);
  });

  it('壊れた DB でも安全コピーを取り、復元できる', async () => {
    const mgr = new FileBackupManager(dbPath, 1, 0, undefined, { snapshot, onlineCopy });
    mgr.maybeRotate();
    live.close();
    const fd = fs.openSync(dbPath, 'r+');
    fs.writeSync(fd, Buffer.alloc(4096), 0, 4096, 4096); // ページ 2（表 t）を壊す
    fs.closeSync(fd);

    const result = await mgr.restoreFromBackup(1);

    expect(result.safetyCopy).not.toBeNull();
    const r = new Database(dbPath, { readonly: true });
    try {
      expect(r.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 1 });
    } finally {
      r.close();
    }
  });
});
