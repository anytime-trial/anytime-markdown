// Trail 専用の Claude Code フックの後始末。
// 記録用のフック（セーフポイント・振り返り・事後修正指示）は 2026-12-22 に廃止した。旧版が利用者の
// `~/.claude` に置いた登録とスクリプトは自然には消えず、残すと毎ターン spool へ書き続けるため、
// 拡張の起動時に外す。
import * as fs from 'node:fs';

import {
  CLAUDE_DIR,
  readClaudeSettings,
  removeHooksByScript,
  removeObsoleteScript,
  writeClaudeSettings,
} from './claudeHookFiles';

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

/**
 * 旧版が `~/.claude` に置いた Trail 専用フックの登録とスクリプトを外す。利用者のフックには触れない。
 * `~/.claude` が無い・settings.json が壊れている場合は何も変更せず false を返す。
 * 登録を外してからスクリプトを消す（逆順で途中失敗すると、実体の無いフックが残る）。
 */
export function removeTrailHooks(): boolean {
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

  for (const { script } of RETIRED_HOOKS) removeObsoleteScript(script);
  for (const lib of RETIRED_LIBS) removeObsoleteScript(lib);
  return true;
}
