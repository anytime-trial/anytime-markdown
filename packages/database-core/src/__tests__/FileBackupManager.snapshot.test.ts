import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { FileBackupManager } from '../FileBackupManager';

// 開いている SQLite DB を fs で読むと、同じプロセスの POSIX ロックが全部外れる
// （fd を閉じた時点で inode 単位のロックが解放される）。snapshot 指定時は DB ファイルを
// fs で開かず、snapshot が書き出した一貫コピーだけを世代へ回すことを確かめる。
describe('FileBackupManager snapshot option', () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-backup-snapshot-'));
    dbPath = path.join(dir, 'x.db');
    fs.writeFileSync(dbPath, 'live-file-content');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('snapshot の出力を世代へ回し、DB ファイル自体は fs で読まない', () => {
    const readSpy = jest.spyOn(fs, 'readFileSync');
    const copySpy = jest.spyOn(fs, 'copyFileSync');
    const mgr = new FileBackupManager(dbPath, 1, 0, undefined, {
      snapshot: (dest) => fs.writeFileSync(dest, 'consistent-snapshot'),
    });

    expect(mgr.maybeRotate()).toBe(true);

    const touchedDb = [...readSpy.mock.calls, ...copySpy.mock.calls].some((c) => c[0] === dbPath);
    expect(touchedDb).toBe(false);
    readSpy.mockRestore();
    expect(zlib.gunzipSync(fs.readFileSync(`${dbPath}.bak.1.gz`)).toString()).toBe('consistent-snapshot');
    // 中間ファイルを残さない
    expect(fs.readdirSync(dir).sort()).toEqual(['x.db', 'x.db.bak.1.gz']);
  });

  it('snapshot が throw したら既存世代を動かさず、例外を伝える', () => {
    fs.writeFileSync(`${dbPath}.bak.1.gz`, zlib.gzipSync('good-old'));
    const mgr = new FileBackupManager(dbPath, 2, 0, undefined, {
      snapshot: (dest) => {
        fs.writeFileSync(dest, 'partial');
        throw new Error('quick_check failed');
      },
    });

    expect(() => mgr.maybeRotate()).toThrow('quick_check failed');
    expect(zlib.gunzipSync(fs.readFileSync(`${dbPath}.bak.1.gz`)).toString()).toBe('good-old');
    expect(fs.existsSync(`${dbPath}.bak.2.gz`)).toBe(false);
    expect(fs.readdirSync(dir).sort()).toEqual(['x.db', 'x.db.bak.1.gz']);
  });
});
