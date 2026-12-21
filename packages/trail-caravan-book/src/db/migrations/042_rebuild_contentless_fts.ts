import type { CaravanDbConnection } from '../connection/types';
import { rebuildContentlessFtsIndexes } from '../../maintenance/rebuildContentlessFts';

/**
 * 042: 041（applyDestructiveDropSpecSources）が消したノードを contentless FTS5 索引から外すため、
 * エンティティ・エピソードの索引を作り直す（plan 20261221-trail-scope-reduction）。
 *
 * 登録の条件は 041 と同じ（拡張の新版のリリース後、041 → 042 の順。runner.ts のコメント参照）。
 * runner へは 024 / 030 と同じく `requiresFts5: true` で登録する。FTS5 の無い SQLite ビルドでは
 * skip され、記帳もされない。
 *
 * 041 から独立させ、無条件に作り直す。041 の中で「ノードを消したときだけ」作り直すと、
 * 作り直しの失敗後の再実行で 041 が早期 return し、不整合のまま記帳されるため。ここで失敗
 * すれば 042 は記帳されず、次回起動で再試行される（rebuild は単一トランザクションで、
 * 失敗時は元の索引へ巻き戻る）。
 */
export function applyRebuildContentlessFts(conn: CaravanDbConnection): void {
  rebuildContentlessFtsIndexes(conn);
}
