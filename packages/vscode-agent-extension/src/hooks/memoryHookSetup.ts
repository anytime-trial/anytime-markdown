import * as fs from 'node:fs';

import {
  CLAUDE_DIR,
  type ClaudeSettings,
  type HookEntry,
  readClaudeSettings,
  removeHooksByScript,
  removeObsoleteScript,
  upsertHookByScript,
  writeClaudeSettings,
  writeScript,
} from '@anytime-markdown/vscode-common';

const SCRIPT = 'memory-hook.cjs';

/** 本文を書き込む編集ツール。mcp-markdown は docsRoot の log.md を編集し得るため含める。 */
const WRITE_TOOLS = '^(Edit|Write|MultiEdit|mcp__mcp-markdown__(write_markdown|update_section|update_frontmatter))$';

type MemoryHookEvent = 'PreToolUse' | 'Stop' | 'PreCompact' | 'SessionStart';

export interface MemoryHookOptions {
  /** 配置するバンドルの絶対パス。 */
  readonly bundlePath: string;
  /** 応答終了時に記録を促す文脈量（トークン）。0 で促さない。 */
  readonly flushThresholdTokens: number;
}

function memoryHookEntries(flushThresholdTokens: number): Record<MemoryHookEvent, HookEntry> {
  const entry = (args: string, timeout: number, matcher?: string): HookEntry => ({
    ...(matcher ? { matcher } : {}),
    hooks: [{ type: 'command', command: `node ~/.claude/scripts/${SCRIPT} ${args}`, timeout }],
  });
  // コマンドの引数に小数や負号が入ると、拡張が登録したフックだと見分けられず重複登録になる。
  const threshold = Math.max(0, Math.trunc(flushThresholdTokens) || 0);
  return {
    PreToolUse: entry('pre-tool', 5, WRITE_TOOLS),
    Stop: entry(`stop ${threshold}`, 10),
    // 会話ログ全体を読むため、長いセッションを見込んで余裕を持たせる。
    PreCompact: entry('pre-compact', 30),
    SessionStart: entry('session-start', 5),
  };
}

function updateSettings(update: (settings: ClaudeSettings) => void): boolean {
  if (!fs.existsSync(CLAUDE_DIR)) return false;
  const settings = readClaudeSettings();
  if (!settings) return false;
  update(settings);
  writeClaudeSettings(settings);
  return true;
}

/**
 * 記憶層のフックを `~/.claude` へ配置し、settings.json に登録する。
 * `~/.claude` が無い・settings.json が壊れている場合は何も変更せず false を返す。
 * バンドルの読み書きに失敗したときは例外を投げ、登録しない（スクリプトの無い登録を残さない）。
 */
export function setupMemoryHooks({ bundlePath, flushThresholdTokens }: MemoryHookOptions): boolean {
  return updateSettings((settings) => {
    writeScript(SCRIPT, fs.readFileSync(bundlePath, 'utf-8'));
    const hooks = (settings.hooks ??= {});
    const entries = Object.entries(memoryHookEntries(flushThresholdTokens)) as [MemoryHookEvent, HookEntry][];
    for (const [event, entry] of entries) {
      hooks[event] = upsertHookByScript(hooks[event] ?? [], SCRIPT, entry);
    }
  });
}

/** 記憶層のフックの登録とスクリプトを外す。 */
export function removeMemoryHooks(): boolean {
  return updateSettings((settings) => {
    const hooks = settings.hooks ?? {};
    for (const event of Object.keys(memoryHookEntries(0)) as MemoryHookEvent[]) {
      const current = hooks[event];
      if (current) hooks[event] = removeHooksByScript(current, SCRIPT);
    }
    removeObsoleteScript(SCRIPT);
  });
}
