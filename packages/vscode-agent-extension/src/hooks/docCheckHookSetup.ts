import * as fs from 'node:fs';
import * as path from 'node:path';

import { type HookEntry, removeHookHandlers } from './claudeHookFiles';

export const DOC_CHECK_MARKER = 'anytime-doc-authoring/scripts/doc-check.cjs';
/** ワークスペース内のスクリプトの位置（スキル配置先からの相対）。 */
export const DOC_CHECK_SCRIPT_REL_PATH = '.claude/skills/anytime-doc-authoring/scripts/doc-check.cjs';
// Claude Code はフックを bash 系シェルで実行する前提（Windows は Git Bash）で $CLAUDE_PROJECT_DIR を展開する。
export const DOC_CHECK_COMMAND = 'node "$CLAUDE_PROJECT_DIR/.claude/skills/anytime-doc-authoring/scripts/doc-check.cjs"';

type Settings = Record<string, unknown>;
type Result = { changed: boolean; settings: Settings };

function isObject(value: unknown): value is Settings {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 拡張が登録したハンドラか。登録したコマンドと全文が一致するものだけを自分のものとする。
 * Why not: マーカーを含むかどうかでは判定しない。`doc-check.cjs && own.sh` のように利用者が処理を
 * つなげたコマンドや、別の場所に置いた同名のスクリプトまで拡張のものとして消してしまう。
 * 登録したコマンドは、markdown 拡張にあった頃から DOC_CHECK_COMMAND の 1 形だけである。
 */
function isOwnHandler(hook: { command?: unknown }): boolean {
  return hook.command === DOC_CHECK_COMMAND;
}

/** removeHookHandlers へ渡せる形（hooks がオブジェクトの配列）か。形の違うエントリは触らずに残す。 */
function isHookEntry(entry: unknown): entry is HookEntry {
  return isObject(entry) && Array.isArray(entry.hooks) && entry.hooks.every(isObject);
}

function ownHandlerCount(stop: readonly unknown[]): number {
  return stop.reduce<number>(
    (count, entry) => count + (isHookEntry(entry) ? entry.hooks.filter(isOwnHandler).length : 0),
    0,
  );
}

/** 拡張のハンドラだけを外す。同じエントリにある利用者のハンドラは残す（規則は removeHookHandlers が持つ）。 */
function removeOwnHandlers(stop: readonly unknown[]): unknown[] {
  return stop.flatMap((entry) => (isHookEntry(entry) ? removeHookHandlers([entry], isOwnHandler) : [entry]));
}

function desiredEntry(): Settings {
  return { hooks: [{ type: 'command', command: DOC_CHECK_COMMAND, timeout: 10 }] };
}

function isDesiredEntry(entry: unknown): boolean {
  if (!isObject(entry) || Object.keys(entry).length !== 1 || !Array.isArray(entry.hooks) || entry.hooks.length !== 1) { return false; }
  const hook = entry.hooks[0];
  return isObject(hook) && Object.keys(hook).length === 3 &&
    hook.type === 'command' && hook.command === DOC_CHECK_COMMAND && hook.timeout === 10;
}

function splitSettings(settings: Settings): { hooks: Settings; stop: unknown[] } {
  const hooks = isObject(settings.hooks) ? settings.hooks : {};
  return { hooks, stop: Array.isArray(hooks.Stop) ? hooks.Stop : [] };
}

export function upsertDocCheckHook(settings: Settings): Result {
  const { hooks, stop } = splitSettings(settings);
  if (ownHandlerCount(stop) === 1 && stop.some(isDesiredEntry)) { return { changed: false, settings: { ...settings } }; }
  return {
    changed: true,
    settings: { ...settings, hooks: { ...hooks, Stop: [...removeOwnHandlers(stop), desiredEntry()] } },
  };
}

export function removeDocCheckHook(settings: Settings): Result {
  const { hooks, stop } = splitSettings(settings);
  if (ownHandlerCount(stop) === 0) { return { changed: false, settings: { ...settings } }; }
  const retained = removeOwnHandlers(stop);
  const nextHooks: Settings = { ...hooks };
  if (retained.length === 0) { delete nextHooks.Stop; }
  else { nextHooks.Stop = retained; }
  const nextSettings: Settings = { ...settings };
  if (Object.keys(nextHooks).length === 0) { delete nextSettings.hooks; }
  else { nextSettings.hooks = nextHooks; }
  return { changed: true, settings: nextSettings };
}

export function reconcileDocCheckHook(opts: {
  workspaceFsPath: string;
  enabled: boolean;
  log: (level: 'info' | 'error', message: string) => void;
}): 'registered' | 'removed' | 'unchanged' | 'skipped' {
  const dir = path.join(opts.workspaceFsPath, '.claude');
  const file = path.join(dir, 'settings.local.json');
  let temporary: string | undefined;
  try {
    const present = fs.existsSync(file);
    if (!present && !opts.enabled) { return 'unchanged'; }
    let settings: Settings = {};
    if (present) {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!isObject(parsed)) {
        opts.log('error', `Claude Code 設定の最上位がオブジェクトではありません: ${file}`);
        return 'skipped';
      }
      settings = parsed;
    }
    // スクリプトが無いまま登録すると、Stop のたびに node が起動に失敗してエラーを出すため外す。
    const register = opts.enabled && fs.existsSync(path.join(opts.workspaceFsPath, DOC_CHECK_SCRIPT_REL_PATH));
    const result = register ? upsertDocCheckHook(settings) : removeDocCheckHook(settings);
    if (!result.changed) { return 'unchanged'; }
    fs.mkdirSync(dir, { recursive: true });
    temporary = path.join(dir, `.settings.local.json.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
    fs.writeFileSync(temporary, `${JSON.stringify(result.settings, null, 2)}\n`);
    fs.renameSync(temporary, file);
    temporary = undefined;
    opts.log('info', `Claude Code 文書点検フックを${register ? '登録' : '削除'}しました: ${file}`);
    return register ? 'registered' : 'removed';
  } catch (error) {
    opts.log('error', `Claude Code 文書点検フックの設定に失敗しました: ${String(error)}`);
    return 'skipped';
  } finally {
    if (temporary) {
      try { fs.unlinkSync(temporary); } catch { /* cleanup best effort */ }
    }
  }
}
