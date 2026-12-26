// `~/.claude` のフックスクリプトと settings.json を扱う部品。
// claudeHookSetup と memoryHookSetup が同じ settings.json を更新するため、読み書きの規則をここに一本化する。
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { writeFileAtomic } from '@anytime-markdown/vscode-common';

export const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const SETTINGS_PATH = path.join(CLAUDE_DIR, 'settings.json');
const SCRIPTS_DIR = path.join(CLAUDE_DIR, 'scripts');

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
    PreCompact?: HookEntry[];
  };
  [key: string]: unknown;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * command が拡張の登録した形（`[AGENT_HOME='…'|TRAIL_HOME='…'] [bash|node] ~/.claude/scripts/<script> [引数]`）か。
 * コマンド全体で照合する。一部だけの一致では、`my-safe-point.sh`、別の場所にある同名のスクリプト、
 * `safe-point.sh && own.sh` のような利用者のフックまで消してしまう。
 * 空白に改行を含めないのは、シェルでは改行が次のコマンドの始まりになるため。
 * 形が違えば利用者のものとして残す。同じスクリプトが 2 回走ることはあるが、利用者の処理を失うより害が小さい。
 */
function isManagedCommand(command: string, script: string): boolean {
  const home = ['~', '$HOME', '${HOME}', os.homedir()].map(escapeRegExp).join('|');
  const tail = ['', '.claude', 'scripts', script].map(escapeRegExp).join(String.raw`[\\/]`);
  const env = String.raw`(?:(?:AGENT|TRAIL)_HOME='[^'\n]*'[ \t]+)?`;
  const target = String.raw`["']?(?:${home})["']?${tail}["']?`;
  return new RegExp(String.raw`^${env}(?:(?:bash|node)[ \t]+)?${target}(?:[ \t]+[\w-]+)*$`).test(command);
}

const handlerCalls = (script: string) => (h: HookHandler): boolean =>
  !!h.command && isManagedCommand(h.command, script);

/**
 * isTarget に当たるハンドラを外す。ハンドラが残らないエントリは消す。
 * エントリごと消さないのは、利用者が同じエントリへ自分のフックを足していることがあるため。
 */
export function removeHookHandlers(
  entries: HookEntry[],
  isTarget: (handler: HookHandler) => boolean,
): HookEntry[] {
  return entries.flatMap((e) => {
    if (!e.hooks?.some(isTarget)) return [e];
    const rest = e.hooks.filter((h) => !isTarget(h));
    return rest.length > 0 ? [{ ...e, hooks: rest }] : [];
  });
}

/** 拡張が登録した `~/.claude/scripts/<script>` のフックを外す。 */
export function removeHooksByScript(entries: HookEntry[], script: string): HookEntry[] {
  return removeHookHandlers(entries, handlerCalls(script));
}

/**
 * 拡張が登録した `~/.claude/scripts/<script>` のフックを entry 1 件へ置き換える。無ければ末尾へ足す（idempotent 登録用）。
 * 元の位置を保つのは、claudeHookSetup と memoryHookSetup が同じイベントへ登録するため。外して末尾へ足すと、
 * 起動のたびに両者の順序が入れ替わり settings.json が書き換わり続ける。
 * 利用者のフックと同居している場合は、利用者の分を元のエントリに残し、その直後へ entry を置く。
 */
export function upsertHookByScript(entries: HookEntry[], script: string, entry: HookEntry): HookEntry[] {
  const index = entries.findIndex((e) => e.hooks?.some(handlerCalls(script)));
  if (index === -1) return [...entries, entry];
  return [
    ...removeHooksByScript(entries.slice(0, index + 1), script),
    entry,
    ...removeHooksByScript(entries.slice(index + 1), script),
  ];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** ハンドラはオブジェクトで、command があれば文字列（command 以外の種類のハンドラも残せるよう、type は問わない）。 */
function isHookHandlerList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every((handler) => isPlainObject(handler) && (handler.command === undefined || typeof handler.command === 'string'))
  );
}

function isHookEntryList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every((entry) => isPlainObject(entry) && (entry.hooks === undefined || isHookHandlerList(entry.hooks)))
  );
}

/** フックの登録・削除が前提にしている形か（最上位と hooks がオブジェクトで、各イベントがエントリの配列）。 */
function isClaudeSettings(value: unknown): value is ClaudeSettings {
  if (!isPlainObject(value)) return false;
  if (value.hooks === undefined) return true;
  return isPlainObject(value.hooks) && Object.values(value.hooks).every(isHookEntryList);
}

/**
 * settings.json を読む。ファイルが無ければ空の設定を返す。
 * 壊れている・読めない・設定の形でない場合は undefined（既存の設定を失わないよう、呼び出し側は書き込みを中止する）。
 */
export function readClaudeSettings(): ClaudeSettings | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
    return isClaudeSettings(parsed) ? parsed : undefined;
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
