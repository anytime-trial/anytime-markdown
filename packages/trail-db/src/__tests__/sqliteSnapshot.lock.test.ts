import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import Database from 'better-sqlite3';

import { FileTrailStorage } from '../ITrailStorage';
import { noopDbLogger } from '../DbLogger';
import { FileKnowledgeBaseSnapshotter } from '../KnowledgeBaseSnapshotter';
import { copySqliteDbOnlineWithDist, snapshotSqliteDb } from '../internal/sqliteSnapshot';

// 開いている SQLite DB を同じプロセスから fs で読むと POSIX ロックが全部外れ、別プロセスが
// 使用中の -wal を削除できる（2026-11-21 の caravan-book.db 破損の原因）。activity.db の
// 起動時バックアップと KB Pre-write Snapshot も、デーモン内で DB を開いたまま走る。

function openAndCloseInAnotherProcess(dbPath: string): void {
  const modulePath = require.resolve('better-sqlite3');
  const script = `const D=require(${JSON.stringify(modulePath)});const d=new D(${JSON.stringify(dbPath)});d.prepare('select count(*) from t').get();d.close();`;
  execFileSync(process.execPath, ['-e', script]);
}

describe('activity.db のバックアップを DB を開いたプロセスから取る', () => {
  let dir: string;
  let dbPath: string;
  let live: Database.Database;
  const snapshot = (dest: string): void => snapshotSqliteDb(dbPath, dest, null);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-db-snapshot-lock-'));
    dbPath = path.join(dir, 'activity.db');
    live = new Database(dbPath);
    live.pragma('journal_mode = WAL');
    live.exec('CREATE TABLE t(x)');
    live.prepare('INSERT INTO t VALUES (1)').run();
  });

  afterEach(() => {
    live.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('起動時バックアップの後も、別プロセスに -wal を削除させない', () => {
    new FileTrailStorage(dbPath, 1, 0, { snapshot }).maybeRotateBackup();
    openAndCloseInAnotherProcess(dbPath);
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(true);
  });

  it('KB スナップショットの後も、別プロセスに -wal を削除させない', () => {
    const s = new FileKnowledgeBaseSnapshotter(dbPath, noopDbLogger, { snapshot });
    expect(s.snapshotBeforeDestructiveWrite('activity_current_graphs').created).toBe(true);
    openAndCloseInAnotherProcess(dbPath);
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(true);
  });

  it('WAL にだけある書込もスナップショットに含める', () => {
    live.prepare('INSERT INTO t VALUES (2)').run();
    new FileTrailStorage(dbPath, 1, 0, { snapshot }).maybeRotateBackup();
    const restored = path.join(dir, 'restored.db');
    fs.writeFileSync(restored, zlib.gunzipSync(fs.readFileSync(`${dbPath}.bak.1.gz`)));
    const r = new Database(restored, { readonly: true });
    try {
      expect(r.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 2 });
    } finally {
      r.close();
    }
  });

  it('quick_check を通らない DB は退避せず throw する', () => {
    const corrupt = path.join(dir, 'corrupt.db');
    const c = new Database(corrupt);
    c.exec('CREATE TABLE a(x)');
    const ins = c.prepare('INSERT INTO a VALUES (?)');
    for (let i = 0; i < 2000; i++) ins.run('v'.repeat(100) + i);
    c.close();
    const fd = fs.openSync(corrupt, 'r+');
    fs.writeSync(fd, Buffer.alloc(4096 * 3), 0, 4096 * 3, 4096 * 2);
    fs.closeSync(fd);

    expect(() => snapshotSqliteDb(corrupt, path.join(dir, 'out.db'), null)).toThrow(/quick_check/);
    expect(fs.existsSync(path.join(dir, 'out.db'))).toBe(false);
  });

  it('復元も SQLite 経由で書き戻し、開いたままの接続に復元内容が見え、-wal を別プロセスに消させない', async () => {
    const onlineCopy = (from: string, to: string): Promise<void> => copySqliteDbOnlineWithDist(from, to, null);
    const storage = new FileTrailStorage(dbPath, 1, 0, { snapshot, onlineCopy });
    storage.maybeRotateBackup(); // 1 行の世代
    live.prepare('INSERT INTO t VALUES (2)').run();

    const result = await storage.restoreFromBackup(1);

    expect(live.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 1 });
    openAndCloseInAnotherProcess(dbPath);
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(true);
    expect(live.pragma('quick_check', { simple: true })).toBe('ok');
    expect(result.safetyCopy).not.toBeNull();
  });
});
