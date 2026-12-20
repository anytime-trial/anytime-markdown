/**
 * Claude Code の JSONL は 1 回の応答を content ブロックごとの複数行に分け、各行に同じ usage を書く。
 * 行ごとに足すとトークンとコストを数倍に数えるため、応答（requestId）ごとに 1 行だけを数える。
 */

export interface ResponseUsageRow {
  readonly uuid: string;
  /** 無い行（Codex・エラー応答など）は、それ自体を 1 つの応答として扱う。 */
  readonly requestId: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly hasSkill: boolean;
}

/**
 * ツール呼び出し 1 回あたりのトークン数を、呼び出しを記録した行の uuid ごとに返す。
 *
 * 1 回の応答のツール呼び出しは別々の行に分かれるため、応答の usage を応答全体の呼び出し数で割る。
 * messages に無い uuid は結果にも含めない。
 *
 * @param toolCallUuids 呼び出し 1 回につき 1 要素（同じ行の呼び出しは同じ uuid が並ぶ）
 */
export function tokensPerToolCall(
  toolCallUuids: Iterable<string>,
  messages: Iterable<{ readonly uuid: string; readonly requestId: string | null; readonly tokens: number }>,
): Map<string, number> {
  const keyByUuid = new Map<string, string>();
  const tokensByKey = new Map<string, number>();
  for (const m of messages) {
    const key = m.requestId || m.uuid;
    keyByUuid.set(m.uuid, key);
    tokensByKey.set(key, Math.max(tokensByKey.get(key) ?? 0, m.tokens));
  }
  const callsByKey = new Map<string, number>();
  for (const uuid of toolCallUuids) {
    const key = keyByUuid.get(uuid);
    if (key !== undefined) callsByKey.set(key, (callsByKey.get(key) ?? 0) + 1);
  }
  const result = new Map<string, number>();
  for (const [uuid, key] of keyByUuid) {
    result.set(uuid, Math.round((tokensByKey.get(key) ?? 0) / (callsByKey.get(key) ?? 1)));
  }
  return result;
}

/**
 * a が b より、応答の usage を代表する行としてふさわしいか。
 *
 * 途中経過を書く版の記録では最後の行だけが確定値を持つため、出力の多い行を採る。値が同じなら、
 * スキル別の集計が行の skill を見るので skill を持つ行を、それも同じなら後の行を採る。
 */
function supersedes(a: ResponseUsageRow, b: ResponseUsageRow): boolean {
  if (a.outputTokens !== b.outputTokens) return a.outputTokens > b.outputTokens;
  const context = (r: ResponseUsageRow): number => r.inputTokens + r.cacheReadTokens + r.cacheCreationTokens;
  if (context(a) !== context(b)) return context(a) > context(b);
  return a.hasSkill || !b.hasSkill;
}

/** usage を合計するときに除く行（同じ応答の別の行で数える行）の uuid を返す。rows は記録順。 */
export function findDuplicateUsageRows(rows: Iterable<ResponseUsageRow>): Set<string> {
  const representatives = new Map<string, ResponseUsageRow>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    if (!row.requestId) continue;
    const current = representatives.get(row.requestId);
    if (current && !supersedes(row, current)) {
      if (current.uuid !== row.uuid) duplicates.add(row.uuid);
      continue;
    }
    if (current) duplicates.add(current.uuid);
    // 同じ uuid の行が繰り返されたとき、代表を除く側に残さない
    duplicates.delete(row.uuid);
    representatives.set(row.requestId, row);
  }
  return duplicates;
}
