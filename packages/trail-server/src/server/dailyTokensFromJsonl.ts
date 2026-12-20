/**
 * 当日のトークン消費量を Claude Code の JSONL から数える（activity.db へ未取込のときの代替）。
 *
 * 定義は trail-db の getDailyTokensToday にそろえる。予算の上限は 1 つの設定値で、取込の有無に
 * よって別の量と比べると、警告の出る時点が変わってしまうため。対象は当日（JST）の応答の
 * input + output。キャッシュは含めない。usage の無い応答は、ある応答の平均で補う。
 *
 * Codex のセッションは対象外（DB は取り込んでいれば含む）。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { findDuplicateUsageRows, type ResponseUsageRow } from '@anytime-markdown/trail-activity';
import { listClaudeSessionFiles } from '@anytime-markdown/trail-db';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** nowMs を含む JST の 1 日が始まる時刻。JST に夏時間は無いため固定の差で求まる。 */
function startOfJstDay(nowMs: number): number {
  return Math.floor((nowMs + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS;
}

interface AssistantLine {
  readonly type?: string;
  readonly uuid?: string;
  readonly requestId?: string;
  readonly isMeta?: boolean;
  readonly timestamp?: string;
  readonly message?: {
    readonly usage?: {
      readonly input_tokens?: number;
      readonly output_tokens?: number;
      readonly cache_read_input_tokens?: number;
      readonly cache_creation_input_tokens?: number;
    };
  };
}

export interface DailyTokensFromJsonlOptions {
  /** `~/.claude/projects`。テストから本番の場所を読まないよう、既定値は持たない。 */
  readonly projectsDir: string;
  readonly nowMs: number;
  readonly logger: { warn(message: string): void };
}

/** 取込と同じ関数で列挙し、数えるファイルの範囲を DB とそろえる。 */
function* listSessionFiles(projectsDir: string): Generator<string> {
  for (const project of fs.readdirSync(projectsDir)) {
    for (const session of listClaudeSessionFiles(path.join(projectsDir, project))) {
      yield session.mainFile;
      yield* session.subagentFiles;
    }
  }
}

function parseAssistantLine(line: string): AssistantLine | null {
  // 大半を占める user / tool_result 行を JSON.parse しないための絞り込み
  if (!line.includes('"assistant"')) return null;
  try {
    const entry = JSON.parse(line) as AssistantLine;
    // isMeta の行は取込でも除かれる
    return entry.type === 'assistant' && entry.isMeta !== true ? entry : null;
  } catch {
    // 書き込み途中の最終行は壊れた JSON になる。次の集計で読めるため数えない。
    return null;
  }
}

/** ファイル内の当日の応答行を返す。既に別のファイルで見た行は除く。 */
function readDayRows(filePath: string, dayStart: number, seen: Set<string>): ResponseUsageRow[] {
  const rows: ResponseUsageRow[] = [];
  for (const line of fs.readFileSync(filePath, 'utf-8').split('\n')) {
    const entry = parseAssistantLine(line);
    if (!entry) continue;
    const at = Date.parse(entry.timestamp ?? '');
    if (!(at >= dayStart && at < dayStart + DAY_MS)) continue;
    // 再開したセッションのファイルには元の応答が複製される。DB は uuid が主キーなので 1 行になる
    // （uuid の無い行は空文字で取り込まれ、やはり 1 行になる）。
    const uuid = entry.uuid ?? '';
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    const u = entry.message?.usage;
    rows.push({
      uuid,
      requestId: entry.requestId ?? null,
      inputTokens: u?.input_tokens ?? 0,
      outputTokens: u?.output_tokens ?? 0,
      cacheReadTokens: u?.cache_read_input_tokens ?? 0,
      cacheCreationTokens: u?.cache_creation_input_tokens ?? 0,
      // skill は同じ値の行から代表を選ぶためだけに使われ、合計には影響しない
      hasSkill: false,
    });
  }
  return rows;
}

export function sumDailyTokensFromJsonl(opts: DailyTokensFromJsonlOptions): number {
  const dayStart = startOfJstDay(opts.nowMs);
  const seen = new Set<string>();
  const rows: ResponseUsageRow[] = [];
  try {
    for (const filePath of listSessionFiles(opts.projectsDir)) {
      try {
        // 当日より前に更新が止まったファイルに、当日の応答は無い
        if (fs.statSync(filePath).mtimeMs < dayStart) continue;
        for (const row of readDayRows(filePath, dayStart, seen)) rows.push(row);
      } catch (err) {
        opts.logger.warn(
          `[dailyTokensFromJsonl] skipped ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  } catch (err) {
    opts.logger.warn(`[dailyTokensFromJsonl] scan failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  // 1 回の応答は複数行に分かれ、各行が同じ usage を持つ。DB と同じ関数で 1 行に絞る
  const duplicates = findDuplicateUsageRows(rows);
  const responses = rows.filter((r) => !duplicates.has(r.uuid));
  const tokens = responses.reduce((sum, r) => sum + r.inputTokens + r.outputTokens, 0);
  const observed = responses.filter(
    (r) => r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheCreationTokens > 0,
  ).length;
  return Math.round(tokens * (observed > 0 ? responses.length / observed : 1));
}
