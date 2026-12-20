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

const jstDateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** JST の日付を YYYY-MM-DD で返す（'sv-SE' は ISO 8601 と同じ並びになる）。 */
function formatJstDate(ms: number): string {
  return jstDateFormatter.format(ms);
}

interface AssistantLine {
  readonly type?: string;
  readonly uuid?: string;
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

interface Tally {
  tokens: number;
  turns: number;
  missingTurns: number;
}

/** 取込対象と同じ範囲（セッション本体と、その subagents 配下）の JSONL を列挙する。 */
function* listSessionFiles(projectsDir: string): Generator<string> {
  for (const project of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    const projectPath = path.join(projectsDir, project.name);
    for (const entry of fs.readdirSync(projectPath, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const subagentDir = path.join(projectPath, entry.name, 'subagents');
        if (!fs.existsSync(subagentDir)) continue;
        for (const name of fs.readdirSync(subagentDir)) {
          if (name.endsWith('.jsonl')) yield path.join(subagentDir, name);
        }
      } else if (entry.name.endsWith('.jsonl')) {
        yield path.join(projectPath, entry.name);
      }
    }
  }
}

function parseAssistantLine(line: string): AssistantLine | null {
  // 大半を占める user / tool_result 行を JSON.parse しないための絞り込み
  if (!line.includes('"assistant"')) return null;
  try {
    const entry = JSON.parse(line) as AssistantLine;
    return entry.type === 'assistant' ? entry : null;
  } catch {
    // 書き込み途中の最終行は壊れた JSON になる。次の集計で読めるため数えない。
    return null;
  }
}

function addFile(filePath: string, today: string, seen: Set<string>, tally: Tally): void {
  for (const line of fs.readFileSync(filePath, 'utf-8').split('\n')) {
    const entry = parseAssistantLine(line);
    if (!entry) continue;
    const at = Date.parse(entry.timestamp ?? '');
    if (Number.isNaN(at) || formatJstDate(at) !== today) continue;
    // 再開したセッションのファイルには元の応答が複製される。DB は uuid が主キーなので 1 行になる。
    if (entry.uuid) {
      if (seen.has(entry.uuid)) continue;
      seen.add(entry.uuid);
    }
    const u = entry.message?.usage;
    const tokens = (u?.input_tokens ?? 0) + (u?.output_tokens ?? 0);
    const cached = (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
    tally.tokens += tokens;
    tally.turns++;
    if (tokens + cached === 0) tally.missingTurns++;
  }
}

export function sumDailyTokensFromJsonl(opts: DailyTokensFromJsonlOptions): number {
  const today = formatJstDate(opts.nowMs);
  const seen = new Set<string>();
  const tally: Tally = { tokens: 0, turns: 0, missingTurns: 0 };
  try {
    for (const filePath of listSessionFiles(opts.projectsDir)) {
      try {
        if (formatJstDate(fs.statSync(filePath).mtimeMs) !== today) continue;
        addFile(filePath, today, seen, tally);
      } catch (err) {
        opts.logger.warn(
          `[dailyTokensFromJsonl] skipped ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  } catch (err) {
    opts.logger.warn(`[dailyTokensFromJsonl] scan failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const observed = tally.turns - tally.missingTurns;
  return Math.round(tally.tokens * (observed > 0 ? tally.turns / observed : 1));
}
