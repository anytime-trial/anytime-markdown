/**
 * CaravanDbConnection 実装 (BetterSqlite3CaravanDb) の挙動を保証する contract テスト。
 *
 * sql.js driver は撤去済 (better-sqlite3 一本化)。
 */
import { BetterSqlite3CaravanDb } from '../../../src/db/connection/BetterSqlite3CaravanDb';
import type { CaravanDbConnection } from '../../../src/db/connection/types';

describe('CaravanDbConnection contract (BetterSqlite3)', () => {
  let conn: CaravanDbConnection;

  beforeEach(() => {
    conn = BetterSqlite3CaravanDb.openInCaravan();
    conn.execMany(`
      CREATE TABLE t (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        blob BLOB
      ) STRICT;
    `);
  });

  afterEach(() => conn.close());

  test('exec で空結果は columns だけ返す', () => {
    const r = conn.exec(`SELECT id, name FROM t WHERE id = ?`, [9999]);
    expect(r[0].columns).toEqual(['id', 'name']);
    expect(r[0].values).toEqual([]);
  });

  // 2026-11-29 回帰: 列名で行を組み立てていたため、JOIN で同名の列（r.id と rf.id など）を返すと
  // 後の列の値で前の列が上書きされ、get_review_history の review_id に指摘の id が入っていた。
  // exec は sql.js と同じく列の位置で値を返す
  test('exec は同名の列を位置どおりに返す（後の列で前の列を上書きしない）', () => {
    conn.run(`INSERT INTO t (id, name) VALUES (1, 'a'), (2, 'b')`);
    const r = conn.exec(`SELECT x.id, y.id, x.name FROM t x JOIN t y ON y.id = x.id + 1`);
    expect(r[0].columns).toEqual(['id', 'id', 'name']);
    expect(r[0].values).toEqual([[1, 2, 'a']]);
  });

  test('run で changes が記録される', () => {
    conn.run(`INSERT INTO t(name) VALUES (?)`, ['a']);
    expect(conn.getRowsModified()).toBe(1);
    conn.run(`INSERT INTO t(name) VALUES (?), (?)`, ['b', 'c']);
    expect(conn.getRowsModified()).toBe(2);
  });

  test('prepare().all() は RowObject[] を返す', () => {
    conn.run(`INSERT INTO t(name) VALUES (?), (?)`, ['a', 'b']);
    const stmt = conn.prepare(`SELECT id, name FROM t ORDER BY id`);
    const rows = stmt.all();
    expect(rows.length).toBe(2);
    expect(rows[0].name).toBe('a');
    expect(rows[1].name).toBe('b');
  });

  test('BLOB を Uint8Array で読み書きできる', () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    conn.run(`INSERT INTO t(name, blob) VALUES (?, ?)`, ['x', bytes]);
    const r = conn.exec(`SELECT blob FROM t WHERE name = ?`, ['x']);
    const stored = r[0].values[0][0] as Uint8Array | Buffer;
    // better-sqlite3 は Buffer を返すため Array.from で吸収する
    expect(Array.from(stored as Uint8Array)).toEqual([1, 2, 3, 4]);
  });

  test('execMany で複数ステートメント実行できる', () => {
    conn.execMany(`
      INSERT INTO t(name) VALUES ('m1');
      INSERT INTO t(name) VALUES ('m2');
    `);
    const r = conn.exec(`SELECT COUNT(*) AS c FROM t`);
    expect(Number(r[0].values[0][0])).toBe(2);
  });

  test('prepare().get() は単一行を返す', () => {
    conn.run(`INSERT INTO t(name) VALUES (?)`, ['solo']);
    const stmt = conn.prepare(`SELECT name FROM t WHERE id = ?`);
    const row = stmt.get(1);
    expect(row?.name).toBe('solo');
    expect(stmt.get(9999)).toBeUndefined();
  });
});
