import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as zlib from 'node:zlib';

import Database from 'better-sqlite3';

import { backupCaravanBookDbFile } from '../../src/db/backup';

/**
 * 別プロセスで DB を開いて閉じる。最後の接続は EXCLUSIVE ロックが取れたときだけ
 * checkpoint して -wal を削除する。こちらのプロセスのロックが外れていれば削除される。
 */
function openAndCloseInAnotherProcess(dbPath: string): void {
  const modulePath = require.resolve('better-sqlite3');
  const script = `const D=require(${JSON.stringify(modulePath)});const d=new D(${JSON.stringify(dbPath)});d.prepare('select count(*) from t').get();d.close();`;
  execFileSync(process.execPath, ['-e', script]);
}

describe('backupCaravanBookDbFile（DB を開いているプロセスからのバックアップ）', () => {
  let dir: string;
  let dbPath: string;
  let live: Database.Database;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-backup-lock-'));
    dbPath = path.join(dir, 'caravan-book.db');
    live = new Database(dbPath);
    live.pragma('journal_mode = WAL');
    live.exec('CREATE TABLE t(x)');
    live.prepare('INSERT INTO t VALUES (1)').run();
  });

  afterEach(() => {
    live.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('バックアップ後も、このプロセスの接続が使う -wal を別プロセスに削除させない', () => {
    expect(backupCaravanBookDbFile(dbPath, { backupIntervalDays: 0 })).toBe(true);

    openAndCloseInAnotherProcess(dbPath);

    expect(fs.existsSync(`${dbPath}-wal`)).toBe(true);
  });

  it('WAL にだけある直近の書込もバックアップに含める', () => {
    live.prepare('INSERT INTO t VALUES (2)').run();
    backupCaravanBookDbFile(dbPath, { backupIntervalDays: 0 });

    const restored = path.join(dir, 'restored.db');
    fs.writeFileSync(restored, zlib.gunzipSync(fs.readFileSync(`${dbPath}.bak.1.gz`)));
    const r = new Database(restored, { readonly: true });
    try {
      expect(r.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 2 });
    } finally {
      r.close();
    }
  });

  it('破損した DB はバックアップせず、既存の世代を残す', () => {
    fs.writeFileSync(`${dbPath}.bak.1.gz`, zlib.gzipSync('good-old'));
    const corrupt = path.join(dir, 'corrupt.db');
    // ヘッダだけ正しく、ページ 2 以降を壊した DB を作る
    const c = new Database(corrupt);
    c.exec('CREATE TABLE a(x); CREATE TABLE b(y);');
    const ins = c.prepare('INSERT INTO a VALUES (?)');
    for (let i = 0; i < 2000; i++) ins.run('v'.repeat(100) + i);
    c.close();
    const fd = fs.openSync(corrupt, 'r+');
    fs.writeSync(fd, Buffer.alloc(4096 * 3), 0, 4096 * 3, 4096 * 2);
    fs.closeSync(fd);
    fs.writeFileSync(`${corrupt}.bak.1.gz`, zlib.gzipSync('good-old'));

    expect(() => backupCaravanBookDbFile(corrupt, { backupIntervalDays: 0 })).toThrow();
    expect(zlib.gunzipSync(fs.readFileSync(`${corrupt}.bak.1.gz`)).toString()).toBe('good-old');
  });
});
