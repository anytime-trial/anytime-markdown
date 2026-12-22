// Flight Record 指示台帳の読み取りが caravan-book.db 上で成立することの検証
// （2026-08-07 の activity.db → caravan-book.db 移設に追随。台帳の書き手は判断ログ log.md の取り込み）。
// mkdtempSync の一時ディレクトリに caravan-book.db を作り、本番 DB へ触れない。

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { openCaravanDb, type OpenedDb } from '../openDb';
import { listOpenInstructionsDirect } from '../instructions';
import { insertInstructionRow } from '../../__tests__/helpers/judgmentFixtures';

describe('openCaravanDb', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-memory-db-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('ファイル不在は readwrite でも throw する（fail-closed。activity.db も無い場所に空 DB を作らない）', async () => {
    const missing = path.join(tempDir, 'caravan-book.db');
    await expect(openCaravanDb(missing, 'readwrite')).rejects.toThrow('caravan-book.db not found');
    expect(fs.existsSync(missing)).toBe(false);
  });

  it('同ディレクトリに activity.db が実在すれば readwrite は新規作成する（宣言を落とさない既存環境の救済）', async () => {
    fs.writeFileSync(path.join(tempDir, 'activity.db'), '');
    const dbPath = path.join(tempDir, 'caravan-book.db');
    const opened = await openCaravanDb(dbPath, 'readwrite');
    try {
      expect(fs.existsSync(dbPath)).toBe(true);
    } finally {
      opened.close();
    }
    // readonly は activity.db が在っても不在 throw のまま（作成は write 経路だけ）
    fs.rmSync(dbPath);
    await expect(openCaravanDb(dbPath, 'readonly')).rejects.toThrow('caravan-book.db not found');
  });

  it('readonly でファイル不在は throw する', async () => {
    await expect(openCaravanDb(path.join(tempDir, 'caravan-book.db'), 'readonly')).rejects.toThrow(
      'caravan-book.db not found',
    );
  });
});

describe('listOpenInstructionsDirect on caravan-book.db', () => {
  let tempDir: string;
  let dbPath: string;
  let opened: OpenedDb;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-memory-db-'));
    dbPath = path.join(tempDir, 'caravan-book.db');
    // 実運用では拡張が caravan-book.db を作る。テストでは空ファイルを先に置く
    // （openCaravanDb は fail-closed で自分では作らないため）。
    fs.writeFileSync(dbPath, '');
    opened = await openCaravanDb(dbPath, 'readwrite');
  });

  afterEach(() => {
    opened.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('未完了のタスクだけを、ワークスペースで絞って新しい順に返す', () => {
    insertInstructionRow(opened.db, {
      id: 'TASK-20261220-old', sessionIds: ['s1'], summary: '古い', workspacePath: '/ws', startedAt: '2026-12-20T00:00:00.000Z',
    });
    insertInstructionRow(opened.db, {
      id: 'TASK-20261221-new', sessionIds: ['s2', 's3'], summary: '新しい', workspacePath: '/ws', startedAt: '2026-12-21T00:00:00.000Z',
    });
    insertInstructionRow(opened.db, {
      id: 'TASK-20261221-done', sessionIds: ['s4'], summary: '完了', workspacePath: '/ws', closedAt: '2026-12-21T05:00:00.000Z',
    });
    insertInstructionRow(opened.db, { id: 'TASK-20261221-other', sessionIds: ['s5'], summary: '別', workspacePath: '/ws-b' });

    const rows = listOpenInstructionsDirect(opened.db, '/ws', 10);

    expect(rows.map((r) => [r.id, r.sessionCount])).toEqual([
      ['TASK-20261221-new', 2],
      ['TASK-20261220-old', 1],
    ]);
    // log.md 由来の指示は人の最初のプロンプトを持たない
    expect(rows[0]?.originPrompt).toBe('');
  });
});
