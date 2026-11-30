import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { FileTrailStorage } from '../TrailDatabase';
import { createStorageBackedTestDb } from './support/createTestDb';

// 起動時バックアップは SQLite 経由（quick_check → VACUUM INTO）になり、壊れた DB や
// SQLITE_BUSY で throw し得る。退避の失敗で Trail 全体の起動を止めない（既存世代は
// FileBackupManager が守る）。caravan-book のバックアップ・KB スナップショットと同じ扱い。
describe('TrailDatabase.init — 起動時バックアップの失敗', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-init-backup-'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('退避が throw しても init は完了し、エラーを stack 付きで残す', async () => {
    const storage = new FileTrailStorage(path.join(dir, 'activity.db'), 1, 0);
    jest.spyOn(storage, 'maybeRotateBackup').mockImplementation(() => {
      throw new Error('quick_check failed for activity.db: malformed');
    });
    const error = jest.fn();
    const logger = { info: jest.fn(), warn: jest.fn(), error, debug: jest.fn() };
    const db = createStorageBackedTestDb(storage, logger as never);

    await expect(db.init()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/backup.*quick_check failed/s);
    db.close();
  });
});
