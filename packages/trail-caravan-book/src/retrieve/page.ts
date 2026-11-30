import type { CaravanDbConnection } from '../db/connection/types';

/**
 * 上限（limit）付きの取得結果（FR-21）。total は上限で切る前の件数で、items.length を上回れば打ち切っている。
 * 既存の取得関数は配列を返す契約のまま残し、総件数が要る呼び出し側（mcp-trail）だけが *Page 版を使う。
 */
export interface Page<T> {
  readonly items: T[];
  readonly total: number;
}

/**
 * 末尾の列に `COUNT(*) OVER () AS total` を置いたクエリ結果から総件数を読む。
 * 総件数を同じクエリで取るのは、件数用に WHERE 句を二重に組むと条件がずれ得るため。
 * 0 行なら 0（上限で切っていない）。
 */
export function totalOf(rows: ReturnType<CaravanDbConnection['exec']>): number {
  const first = rows[0]?.values[0];
  return first === undefined ? 0 : Number(first[first.length - 1]);
}
