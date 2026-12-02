import { truncationReasons, type IncompleteReason } from '@anytime-markdown/trail-caravan-book/query';

/**
 * 上限（limit）付きの R2 ツールの応答（FR-21・FR-23）。打ち切ったときだけ incomplete に
 * truncated_by_limit を載せる。server 層の attachMeta が incomplete を meta.incomplete へ移すため、
 * MCP の応答は配列応答と同じ { items, meta } になる。
 * page が自分で申告した縮退（読めなかった経路の section_failed など）は打ち切りの前に並べて引き継ぐ。
 */
export interface LimitedResponse<T> {
  readonly items: T[];
  readonly incomplete?: IncompleteReason[];
}

export function toLimitedResponse<T>(
  page: {
    readonly items: T[];
    readonly total: number;
    readonly total_is_lower_bound?: true;
    readonly incomplete?: readonly IncompleteReason[];
  },
  unit: string,
  returned: number = page.items.length,
): LimitedResponse<T> {
  const incomplete = [
    ...(page.incomplete ?? []),
    ...truncationReasons(unit, returned, page.total, { totalIsLowerBound: page.total_is_lower_bound === true }),
  ];
  return incomplete.length > 0 ? { items: page.items, incomplete } : { items: page.items };
}
