import type { GitActivityRow } from '@anytime-markdown/agent-core';

/** 通知済みの破壊的操作のうち、最後の行。DB を作り直すと ID は 1 に戻るため、発生時刻と組で覚える。 */
export interface DestructiveOpWatermark {
  readonly id: number;
  readonly occurredAt: string;
}

/**
 * まだ通知していない破壊的操作を選ぶ。
 *
 * 通知済みの行が見つからなければ、DB の作り直しか保持期間切れで消えている。ID は比べられないので、
 * 発生時刻で判定する。
 *
 * 通知済みの記録が無いときは、監視を始めた時刻より後の行だけを選ぶ。記録は workspaceState にあり、
 * 同じフォルダを別プロファイルや別の URI（WSL / ローカル）で開くと、履歴の DB だけが残った状態で始まる。
 * 全件を返すと、保持期間ぶんの過去の操作が一斉に警告として出る。
 *
 * @param last 通知済みの行。数値は、ID だけを覚えていた旧版の記録。
 * @param watchStartedAt 監視を始めた時刻（ISO 8601）。通知済みの記録が無いときの基準。
 */
export function selectUnwarned(
  rows: readonly GitActivityRow[],
  last: DestructiveOpWatermark | number | undefined,
  watchStartedAt: string,
): GitActivityRow[] {
  const destructive = rows.filter((r) => r.destructive);
  if (last === undefined) {
    const startedMs = Date.parse(watchStartedAt);
    return destructive.filter((r) => Date.parse(r.occurredAt) > startedMs);
  }
  if (typeof last === 'number') {
    const isSameDb = destructive.some((r) => r.id >= last);
    return isSameDb ? destructive.filter((r) => r.id > last) : destructive;
  }
  const isSameDb = destructive.some((r) => r.id === last.id && r.occurredAt === last.occurredAt);
  return destructive.filter((r) =>
    isSameDb ? r.id > last.id : Date.parse(r.occurredAt) > Date.parse(last.occurredAt),
  );
}

/** 通知した行（1 件以上）から、次回の判定に使う行を選ぶ。 */
export function toWatermark(warned: readonly GitActivityRow[]): DestructiveOpWatermark {
  const { id, occurredAt } = warned.reduce((latest, r) => (r.id > latest.id ? r : latest));
  return { id, occurredAt };
}
