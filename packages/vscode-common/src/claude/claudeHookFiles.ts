// `~/.claude` のフックスクリプトと settings.json を扱う共通部品。
// Agent 拡張（claudeHookSetup）と Trail 拡張（trailHookSetup）が同じ settings.json を更新するため、
// 読み書きの規則をここに一本化する。
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { writeFileAtomic } from '../mcp/atomicWrite';

export const CLAUDE_DIR = path.join(os.homedir(), '.claude');
export const SETTINGS_PATH = path.join(CLAUDE_DIR, 'settings.json');
export const SCRIPTS_DIR = path.join(CLAUDE_DIR, 'scripts');

export function writeScript(filename: string, content: string): void {
  const scriptPath = path.join(SCRIPTS_DIR, filename);
  // filename に `lib/` 等のサブディレクトリを含む場合も掘る
  fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
  fs.writeFileSync(scriptPath, content, { encoding: 'utf-8', mode: 0o755 });
}

/** リネームで不要になった旧スクリプトを削除する（存在しなければ何もしない）。 */
export function removeObsoleteScript(filename: string): void {
  fs.rmSync(path.join(SCRIPTS_DIR, filename), { force: true });
}

export interface HookHandler {
  type: 'command';
  command: string;
  timeout?: number;
}

export interface HookEntry {
  matcher?: string;
  hooks: HookHandler[];
}

export interface ClaudeSettings {
  hooks?: {
    PreToolUse?: HookEntry[];
    PostToolUse?: HookEntry[];
    Stop?: HookEntry[];
    UserPromptSubmit?: HookEntry[];
    SessionStart?: HookEntry[];
  };
  [key: string]: unknown;
}

/** 指定マーカー文字列を含むフックエントリを除去する（idempotent 更新用） */
export function removeHooksByMarker(entries: HookEntry[], marker: string): HookEntry[] {
  return entries.filter((e) => !e.hooks?.some((h) => h.command?.includes(marker)));
}

/**
 * 指定マーカーを含むエントリを entry 1 件へ置き換える。無ければ末尾へ足す（idempotent 登録用）。
 * 元の位置を保つのは、Agent 拡張と Trail 拡張が同じイベントへ登録するため。外して末尾へ足すと、
 * 起動のたびに両者の順序が入れ替わり settings.json が書き換わり続ける。
 */
export function upsertHookByMarker(entries: HookEntry[], marker: string, entry: HookEntry): HookEntry[] {
  const isTarget = (e: HookEntry): boolean => !!e.hooks?.some((h) => h.command?.includes(marker));
  const index = entries.findIndex(isTarget);
  if (index === -1) return [...entries, entry];
  return entries.flatMap((e, i) => {
    if (i === index) return [entry];
    return isTarget(e) ? [] : [e];
  });
}

/**
 * settings.json を読む。ファイルが無ければ空の設定を返す。
 * 壊れている・読めない場合は undefined（既存の設定を失わないよう、呼び出し側は書き込みを中止する）。
 */
export function readClaudeSettings(): ClaudeSettings | undefined {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')) as ClaudeSettings;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return {};
    return undefined;
  }
}

/**
 * settings.json を書く。途中で失敗しても元の内容が残るよう atomic に置き換え、失敗は例外で知らせる。
 * シンボリックリンク（dotfiles 管理）はリンク先の実体へ書き、リンクを保つ。
 */
export function writeClaudeSettings(settings: ClaudeSettings): void {
  const target = fs.existsSync(SETTINGS_PATH) ? fs.realpathSync(SETTINGS_PATH) : SETTINGS_PATH;
  const warnings: string[] = [];
  if (!writeFileAtomic(target, JSON.stringify(settings, null, 2), (m) => warnings.push(m))) {
    throw new Error(`Failed to write Claude settings: ${warnings.join('; ')}`);
  }
}
