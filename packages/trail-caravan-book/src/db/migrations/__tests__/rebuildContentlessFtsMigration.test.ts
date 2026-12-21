import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import * as rebuildModule from '../../../maintenance/rebuildContentlessFts';
import { applyDestructiveDropSpecSources } from '../041_drop_spec_sources';
import { applyRebuildContentlessFts } from '../042_rebuild_contentless_fts';
import { runMigrations } from '../runner';
import { ftsIds, ids, seedSpecSources } from './specSourcesFixture';

// 042: 041 で消したノードを contentless FTS から外すため、索引を無条件に作り直す

describe('migration 042: applyRebuildContentlessFts', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig042-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db);
    seedSpecSources(db);
    applyDestructiveDropSpecSources(db);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('041 の直後は消したノードが索引に残り、042 の後は引けなくなる', () => {
    expect(ftsIds(db, 'zzspecdocalpha')).toHaveLength(1);

    applyRebuildContentlessFts(db);

    expect(ftsIds(db, 'zzspecdocalpha')).toEqual([]);
    expect(ftsIds(db, 'zzcfouronly')).toEqual([]);
    expect(ftsIds(db, 'zzcfourshared')).toHaveLength(1);
    expect(ftsIds(db, 'zzfilenode')).toHaveLength(1);
    expect(ids(db, 'SELECT COUNT(*) FROM caravan_entities_fts')).toEqual(ids(db, 'SELECT COUNT(*) FROM caravan_entities'));
  });

  it('1 回目の作り直しが失敗しても throw し、2 回目の適用で回復する', () => {
    jest.spyOn(rebuildModule, 'rebuildContentlessFtsIndexes').mockImplementationOnce(() => {
      throw new Error('rebuild failed');
    });

    expect(() => applyRebuildContentlessFts(db)).toThrow(/rebuild failed/);
    expect(ftsIds(db, 'zzspecdocalpha')).toHaveLength(1);

    applyRebuildContentlessFts(db);

    expect(ftsIds(db, 'zzspecdocalpha')).toEqual([]);
    expect(ids(db, 'SELECT COUNT(*) FROM caravan_entities_fts')).toEqual(ids(db, 'SELECT COUNT(*) FROM caravan_entities'));
  });
});
