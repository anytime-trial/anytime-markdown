// Trail 専用の Claude Code フック 4 本。記録を読むのは Trail 拡張だけなので、所有者も Trail 拡張とする。
import * as fs from 'node:fs';

import {
  CLAUDE_DIR,
  type ClaudeSettings,
  readClaudeSettings,
  removeHooksByMarker,
  removeObsoleteScript,
  writeClaudeSettings,
  writeScript,
} from './claudeHookFiles';

function tokenBudgetScriptContent(port: number): string {
  return `#!/bin/bash
PORT="\${ANYTIME_TRAIL_PORT:-${port}}"
SESSION_ID=$(node -e "let d='';process.stdin.resume();process.stdin.setEncoding('utf8');process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).session_id||'')}catch{}})")
if [ -z "$SESSION_ID" ]; then exit 0; fi
curl -s -X POST "http://127.0.0.1:\${PORT}/api/trail/token-budget" \\
  -H "Content-Type: application/json" \\
  -d "{\\"sessionId\\":\\"$\{SESSION_ID\}\\"}" > /dev/null 2>&1 || true
exit 0
`;
}

// lib/stop-hook-spool.sh — Stop フック記録（flight-review / safe-point）のスプール追記。
// 旧方式（デーモンへ curl 直接 POST・失敗を || true で握りつぶし）はデーモン停止中の記録を
// 痕跡なく全損した（2026-07-22〜24 / 07-31 実測）。emergency spool（Phase 5 S2）と同じ
// at-least-once 方式: `<git-common-dir>/anytime/stop-hook-spool.jsonl` へ 1 行追記し、
// trail 拡張（stopHookSpoolDrain）が定期 drain して既存 API へ POST する。
// 追記失敗・滞留上限は同ディレクトリの stop-hook.log へ時刻付きで残す（silent 破棄禁止）。
// 行の形式は agent-core の StopHookSpoolEvent（{kind, payload}）と同一に保つ。
const STOP_HOOK_SPOOL_LIB = `# stop-hook-spool.sh — append one Stop-hook record to <git-common-dir>/anytime/stop-hook-spool.jsonl
# sourced by safe-point.sh / flight-review.sh
# spool_stop_hook_event <cwd> <json-line> : 0=spooled (or dropped+logged), 1=no spool location (caller may fall back)
SPOOL_MAX=2000
LOG_MAX_BYTES=1048576
spool_stop_hook_event() {
  local cwd="\$1" line="\$2"
  local common
  common=$(git -C "\$cwd" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  [ -z "\$common" ] && return 1
  local dir="\$common/anytime"
  local spool="\$dir/stop-hook-spool.jsonl"
  local log="\$dir/stop-hook.log"
  mkdir -p "\$dir" 2>/dev/null || return 1
  # ログの単純ローテーション（1 MiB 超で .old へ退避。失敗イベント時のみ書くため通常は伸びない）
  if [ -f "\$log" ] && [ "$(stat -c %s "\$log" 2>/dev/null || echo 0)" -gt "\$LOG_MAX_BYTES" ]; then
    mv -f "\$log" "\$log.old" 2>/dev/null || true
  fi
  local ts
  ts=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
  if [ -f "\$spool" ] && [ "$(wc -l < "\$spool" 2>/dev/null || echo 0)" -ge "\$SPOOL_MAX" ]; then
    echo "[\$ts] [WARN] spool full (\$SPOOL_MAX); dropped: \${line:0:200}" >> "\$log" 2>/dev/null
    return 0
  fi
  if ! printf '%s\\n' "\$line" >> "\$spool" 2>/dev/null; then
    echo "[\$ts] [ERROR] spool append failed: \${line:0:200}" >> "\$log" 2>/dev/null
  fi
  return 0
}
`;

// safe-point.sh — Stop フック（セッション終了）で HEAD をセーフポイントとしてスプールへ記録する。
// Phase 5 S1 (Emergency Protocol)。git repo 外・detached HEAD は silent skip（常に exit 0）。
// スプール先を解決できない異常時のみ旧方式の best-effort POST へ縮退する。
function safePointScriptContent(port: number): string {
  return `#!/bin/bash
PORT="\${ANYTIME_TRAIL_PORT:-${port}}"
read -r -d '' STDIN_DATA || true
SESSION_ID=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).session_id||'')}catch{}})" 2>/dev/null)
CWD=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).cwd||'')}catch{}})" 2>/dev/null)
[ -z "\$CWD" ] && CWD="\$PWD"
HEAD_SHA=$(git -C "\$CWD" rev-parse HEAD 2>/dev/null)
[ -z "\$HEAD_SHA" ] && exit 0
BRANCH=$(git -C "\$CWD" rev-parse --abbrev-ref HEAD 2>/dev/null)
# detached HEAD はロールバック起点として不安定なため記録しない
[ "\$BRANCH" = "HEAD" ] && exit 0
WORKTREE=$(git -C "\$CWD" rev-parse --show-toplevel 2>/dev/null)
CREATED_AT=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
LINE=$(node -e "process.stdout.write(JSON.stringify({kind:'safe_point',payload:{createdAt:process.argv[1],commitHash:process.argv[2],branch:process.argv[3]||'',worktree:process.argv[4]||'',label:'',source:'stop_hook',sessionId:process.argv[5]||null}}))" "\$CREATED_AT" "\$HEAD_SHA" "\$BRANCH" "\$WORKTREE" "\$SESSION_ID")
. ~/.claude/scripts/lib/stop-hook-spool.sh
if ! spool_stop_hook_event "\$CWD" "\$LINE"; then
  # スプール先の解決失敗（権限等）。記録を落とすよりは旧方式で最善努力する。
  PAYLOAD=$(node -e "process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).payload))" "\$LINE")
  curl -m 3 -s -X POST "http://127.0.0.1:\${PORT}/api/trail/safe-points" \\
    -H "Content-Type: application/json" \\
    -d "\$PAYLOAD" > /dev/null 2>&1 || true
fi
exit 0
`;
}

// flight-review.sh — Stop フック（セッション終了）でデブリーフ記録をスプールへ書く。
// Phase 6 S1 (Flight Review)。transcript の読取・集計は drain 後のサーバー側
// （computeFlightOutcome）が行い、フックは sessionId / transcriptPath / cwd / endedAt の
// 薄い配線のみ。git repo 外はスプール先が無いため旧方式の best-effort POST へ縮退する
// （常に exit 0・fail-open）。
function flightReviewScriptContent(port: number): string {
  return `#!/bin/bash
PORT="\${ANYTIME_TRAIL_PORT:-${port}}"
read -r -d '' STDIN_DATA || true
SESSION_ID=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).session_id||'')}catch{}})" 2>/dev/null)
[ -z "\$SESSION_ID" ] && exit 0
TRANSCRIPT_PATH=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).transcript_path||'')}catch{}})" 2>/dev/null)
CWD=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).cwd||'')}catch{}})" 2>/dev/null)
[ -z "\$CWD" ] && CWD="\$PWD"
ENDED_AT=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
LINE=$(node -e "process.stdout.write(JSON.stringify({kind:'flight_review',payload:{sessionId:process.argv[1],transcriptPath:process.argv[2]||'',cwd:process.argv[3]||'',endedAt:process.argv[4]}}))" "\$SESSION_ID" "\$TRANSCRIPT_PATH" "\$CWD" "\$ENDED_AT")
. ~/.claude/scripts/lib/stop-hook-spool.sh
if ! spool_stop_hook_event "\$CWD" "\$LINE"; then
  # git repo 外・スプール先の解決失敗。記録を落とすよりは旧方式で最善努力する。
  PAYLOAD=$(node -e "process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).payload))" "\$LINE")
  curl -m 3 -s -X POST "http://127.0.0.1:\${PORT}/api/trail/flight-reviews" \\
    -H "Content-Type: application/json" \\
    -d "\$PAYLOAD" > /dev/null 2>&1 || true
fi
exit 0
`;
}

// user-feedback.sh — UserPromptSubmit フック。「前の出力を修正する指示」をプレフィルタで検知した
// 場合のみ trail サーバへ POST する（毎プロンプト送信はしない）。Phase 6 S2 (User Feedback Logging)。
// 判定の正本は trail-activity の detectUserFeedback（サーバ側で再判定・不一致は破棄）。
// ここのプレフィルタ正規表現はその軽量複製で、パターン変更時は両方を更新する。
// サーバ未起動・タイムアウトは silent skip（常に exit 0・fail-open）。
function userFeedbackScriptContent(port: number): string {
  return `#!/bin/bash
PORT="\${ANYTIME_TRAIL_PORT:-${port}}"
read -r -d '' STDIN_DATA || true
PAYLOAD=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{const o=JSON.parse(d);const p=String(o.prompt||'');const sid=String(o.session_id||'');if(!sid||!p)return;const jp=/やり直|やりなおし|違う|違います|ではなく|戻して|間違/;const latin=/\\brevert\\b/i;if(!jp.test(p)&&!latin.test(p))return;process.stdout.write(JSON.stringify({sessionId:sid,occurredAt:new Date().toISOString(),prompt:p.slice(0,1000)}))}catch{}})" 2>/dev/null)
[ -z "\$PAYLOAD" ] && exit 0
curl -m 3 -s -X POST "http://127.0.0.1:\${PORT}/api/trail/user-feedback" \\
  -H "Content-Type: application/json" \\
  -d "\$PAYLOAD" > /dev/null 2>&1 || true
exit 0
`;
}

/** Trail 専用フックのスクリプトを `~/.claude/scripts/` へ配置する。 */
export function writeTrailHookScripts(trailPort: number): void {
  writeScript('lib/stop-hook-spool.sh', STOP_HOOK_SPOOL_LIB); // safe-point / flight-review が source
  writeScript('token-budget.sh', tokenBudgetScriptContent(trailPort));
  writeScript('safe-point.sh', safePointScriptContent(trailPort));
  writeScript('flight-review.sh', flightReviewScriptContent(trailPort));
  writeScript('user-feedback.sh', userFeedbackScriptContent(trailPort));
  removeObsoleteScript('trail-token-budget.sh'); // 旧名（token-budget.sh へリネーム）の孤児を掃除
}

const STOP_HOOKS: ReadonlyArray<{ script: string; command: string }> = [
  { script: 'token-budget.sh', command: '~/.claude/scripts/token-budget.sh' },
  { script: 'safe-point.sh', command: 'bash ~/.claude/scripts/safe-point.sh' },
  { script: 'flight-review.sh', command: 'bash ~/.claude/scripts/flight-review.sh' },
];

/**
 * Trail 専用フックを settings へ登録する（引数を直接変更する）。
 * 同じスクリプトの既存エントリを外してから足すため、Agent 拡張と Trail 拡張の両方が呼んでも 1 本ずつになる。
 */
export function registerTrailHooks(settings: ClaudeSettings): void {
  settings.hooks ??= {};
  // 旧名 trail-token-budget.sh のエントリも外す（旧スクリプトは削除されるため、
  // 残すと存在しないパスを指す stale フックになる）。
  let stop = removeHooksByMarker(settings.hooks.Stop ?? [], 'trail-token-budget.sh');
  for (const { script, command } of STOP_HOOKS) {
    stop = removeHooksByMarker(stop, script);
    stop.push({ hooks: [{ type: 'command', command, timeout: 10 }] });
  }
  settings.hooks.Stop = stop;

  const prompt = removeHooksByMarker(settings.hooks.UserPromptSubmit ?? [], 'user-feedback.sh');
  prompt.push({
    hooks: [{ type: 'command', command: 'bash ~/.claude/scripts/user-feedback.sh', timeout: 5 }],
  });
  settings.hooks.UserPromptSubmit = prompt;
}

/**
 * Trail 拡張の起動時に呼ぶ入口。スクリプトの配置と settings.json への登録を行う。
 * `~/.claude` が無い・settings.json が壊れている場合は何も変更せず false を返す。
 * 書き込みの失敗は例外のまま呼び出し側へ渡す（スクリプトの無い登録を残さない）。
 */
export function setupTrailHooks(trailPort: number): boolean {
  if (!fs.existsSync(CLAUDE_DIR)) return false;
  const settings = readClaudeSettings();
  if (!settings) return false;

  writeTrailHookScripts(trailPort);
  registerTrailHooks(settings);
  writeClaudeSettings(settings);
  return true;
}
