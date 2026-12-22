// Trail 専用の Claude Code フックの後始末。
// 記録用のフック（セーフポイント・振り返り・事後修正指示）は 2026-12-22 に廃止した。旧版が利用者の
// `~/.claude` に置いた登録とスクリプトは自然には消えず、残すと毎ターン spool へ書き続けるため、
// 拡張の起動時に外す。
//
// settings.json の扱いは Agent 拡張の claudeHookFiles.ts と同じ規則に従う。共有しないのは、
// Trail 拡張はもうフックを登録せず、旧版からの移行が済めばこのファイルごと消せるため。
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { writeFileAtomic } from '@anytime-markdown/vscode-common';

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const SETTINGS_PATH = path.join(CLAUDE_DIR, 'settings.json');
const SCRIPTS_DIR = path.join(CLAUDE_DIR, 'scripts');

interface HookEntry {
  hooks?: { command?: string }[];
}

interface ClaudeSettings {
  hooks?: Record<string, HookEntry[] | undefined>;
  [key: string]: unknown;
}

/** 旧版が登録したフック。`trail-token-budget.sh` は `token-budget.sh` の旧名。 */
const RETIRED_HOOKS = [
  { event: 'Stop', script: 'trail-token-budget.sh' },
  { event: 'Stop', script: 'token-budget.sh' },
  { event: 'Stop', script: 'safe-point.sh' },
  { event: 'Stop', script: 'flight-review.sh' },
  { event: 'UserPromptSubmit', script: 'user-feedback.sh' },
] as const;

/** 上のフックだけが読み込んでいた部品。 */
const RETIRED_LIBS = ['lib/stop-hook-spool.sh', 'lib/post-to-trail.sh', 'lib/trail-server-url.cjs'] as const;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * command が旧版の登録した形（`[AGENT_HOME='…'|TRAIL_HOME='…'] [bash|node] ~/.claude/scripts/<script> [引数]`）か。
 * コマンド全体で照合する。一部だけの一致では、`my-safe-point.sh`、別の場所にある同名のスクリプト、
 * `safe-point.sh && own.sh` のような利用者のフックまで消してしまう。
 * 空白に改行を含めないのは、シェルでは改行が次のコマンドの始まりになるため。
 */
function isManagedCommand(command: string, script: string): boolean {
  const home = ['~', '$HOME', '${HOME}', os.homedir()].map(escapeRegExp).join('|');
  const tail = ['', '.claude', 'scripts', script].map(escapeRegExp).join(String.raw`[\\/]`);
  const env = String.raw`(?:(?:AGENT|TRAIL)_HOME='[^'\n]*'[ \t]+)?`;
  const target = String.raw`["']?(?:${home})["']?${tail}["']?`;
  return new RegExp(String.raw`^${env}(?:(?:bash|node)[ \t]+)?${target}(?:[ \t]+[\w-]+)*$`).test(command);
}

/**
 * 旧版が登録した script のフックを外す。フックが残らないエントリは消す。
 * エントリごと消さないのは、利用者が同じエントリへ自分のフックを足していることがあるため。
 */
function removeHooksByScript(entries: HookEntry[], script: string): HookEntry[] {
  const isTarget = (h: { command?: string }): boolean => !!h.command && isManagedCommand(h.command, script);
  return entries.flatMap((e) => {
    if (!e.hooks?.some(isTarget)) return [e];
    const rest = e.hooks.filter((h) => !isTarget(h));
    return rest.length > 0 ? [{ ...e, hooks: rest }] : [];
  });
}

/** ファイルが無ければ空の設定、壊れている・読めない場合は undefined を返す（呼び出し側は書き込みを中止する）。 */
function readClaudeSettings(): ClaudeSettings | undefined {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')) as ClaudeSettings;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return {};
    return undefined;
  }
}

/** atomic に置き換え、失敗は例外で知らせる。シンボリックリンク（dotfiles 管理）はリンク先の実体へ書く。 */
function writeClaudeSettings(settings: ClaudeSettings): void {
  const target = fs.existsSync(SETTINGS_PATH) ? fs.realpathSync(SETTINGS_PATH) : SETTINGS_PATH;
  const warnings: string[] = [];
  if (!writeFileAtomic(target, JSON.stringify(settings, null, 2), (m) => warnings.push(m))) {
    throw new Error(`Failed to write Claude settings: ${warnings.join('; ')}`);
  }
}

const removeScript = (name: string): void => fs.rmSync(path.join(SCRIPTS_DIR, name), { force: true });

/** 後始末のあとも、利用者のフックが script を呼んでいるか（`safe-point.sh && own.sh` など、拡張の形でない登録）。 */
function isStillReferenced(settings: ClaudeSettings, script: string): boolean {
  const name = script.replace(/[.]/g, String.raw`\.`);
  const pattern = new RegExp(String.raw`(?:^|[\\/\s"'])${name}(?![\w.-])`);
  return Object.values(settings.hooks ?? {}).some((entries) =>
    entries?.some((e) => e.hooks?.some((h) => !!h.command && pattern.test(h.command))),
  );
}

/**
 * 旧版が `~/.claude` に置いた Trail 専用フックの登録とスクリプトを外す。利用者のフックには触れない。
 * `~/.claude` が無い・settings.json が壊れている場合は何も変更せず false を返す。
 * 登録を外してからスクリプトを消す（逆順で途中失敗すると、実体の無いフックが残る）。
 * 利用者のフックがまだ呼んでいるスクリプトは、部品ごと残して onKept で知らせる
 * （消すと、つなげてある利用者の処理まで動かなくなる）。
 */
export function removeTrailHooks(onKept?: (script: string) => void): boolean {
  if (!fs.existsSync(CLAUDE_DIR)) return false;
  const settings = readClaudeSettings();
  if (!settings) return false;

  const before = JSON.stringify(settings);
  for (const { event, script } of RETIRED_HOOKS) {
    const entries = settings.hooks?.[event];
    if (settings.hooks && entries) settings.hooks[event] = removeHooksByScript(entries, script);
  }
  // 外すものが無ければ書かない（起動のたびに利用者の settings.json の整形を変えない）
  if (JSON.stringify(settings) !== before) writeClaudeSettings(settings);

  const kept = RETIRED_HOOKS.map((h) => h.script).filter((script) => isStillReferenced(settings, script));
  for (const { script } of RETIRED_HOOKS) {
    if (kept.includes(script)) onKept?.(script);
    else removeScript(script);
  }
  if (kept.length === 0) {
    for (const lib of RETIRED_LIBS) if (!isStillReferenced(settings, lib)) removeScript(lib);
  }
  return true;
}
