// Trail 専用の Claude Code フック 4 本。記録を読むのは Trail 拡張だけなので、所有者も Trail 拡張とする。
import * as fs from 'node:fs';

import {
  CLAUDE_DIR,
  type ClaudeSettings,
  readClaudeSettings,
  removeHooksByScript,
  removeObsoleteScript,
  upsertHookByScript,
  writeClaudeSettings,
  writeScript,
} from './claudeHookFiles';

// lib/trail-server-url.cjs — フックの送信先を決める。
// 設定ポートは使わない。別ウィンドウの daemon がそのポートを使っていると、記録がその DB に混ざる。
// 作業フォルダーから親へ（無ければ worktree の本体で）ワークスペースを 1 つ特定し、その DB の隣に
// daemon が書く trail-server.json を読む。特定したワークスペースの daemon が停止中でも、別の
// ワークスペースへは探しに行かない。
// 書式と生存判定は trail-activity の serverEndpoint.ts / processIdentity.ts、DB の場所は trail-server の
// LepConfig.ts と同じ規則に保つ（フックは拡張のバンドルを読めないため複製する。
// 一致は vscode-trail-extension の trailHookRouting.test.ts が確かめる）。
// 制約: anytimeTrail.lep.configPath は VS Code の設定なので読めない。その設定ファイルで DB の保存先を
// 変えている場合は daemon を見つけられない。
const TRAIL_SERVER_URL_LIB = `// trail-server-url.cjs — print the URL of the Trail server that has this folder's database open.
// usage: node trail-server-url.cjs <cwd>          prints nothing when that server is not running
//        node trail-server-url.cjs --root <cwd>   prints the workspace folder instead
const { execFileSync } = require('node:child_process');
const { accessSync, constants, existsSync, readFileSync, statSync } = require('node:fs');
const { homedir } = require('node:os');
const { delimiter, dirname, isAbsolute, join, resolve } = require('node:path');

const DEFAULT_STORAGE_PATH = '.anytime/trail/db';

// Resolve git to an absolute path. Run by name, Windows searches the current folder before PATH
// and would run a git.exe placed in the repository. Same rule as trail-activity's
// resolveGitExecutable; this script runs on its own and cannot import it.
function resolveGit() {
  const override = process.env.ANYTIME_GIT_PATH;
  if (override) {
    if (!isAbsolute(override)) throw new Error('ANYTIME_GIT_PATH must be an absolute path');
    return override;
  }
  const names = process.platform === 'win32' ? ['git.com', 'git.exe'] : ['git'];
  for (const entry of (process.env.PATH || '').split(delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    // Empty and relative entries point at the current folder.
    if (!isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      try {
        accessSync(candidate, constants.X_OK);
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // not in this entry: try the next one
      }
    }
  }
  throw new Error('git executable not found in PATH (absolute entries only)');
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') console.error('[trail-server-url] ' + file + ': ' + err.message);
    return null;
  }
}

function isAlive(pid, startTime) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (err) {
    if (err.code !== 'EPERM') return false;
  }
  let stat;
  try {
    stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
  } catch {
    return true; // no /proc on this OS: the pid check above is all we have
  }
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return fields[0] !== 'Z' && (startTime === null || fields[19] === startTime);
}

function isLocalHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function storagePath(root) {
  let found;
  for (const file of [
    join(homedir(), '.anytime/trail/lep.json'),
    join(root, '.anytime/trail/lep.json'),
    join(root, '.anytime/trail/lep.local.json'),
  ]) {
    const value = readJson(file)?.database?.storagePath;
    // an empty string is a setting too: it resets a lower tier to the default
    if (typeof value === 'string') found = value;
  }
  return resolve(root, found || DEFAULT_STORAGE_PATH);
}

// A lep.json alone is not enough: a repository may track it, and then every worktree has a copy.
// The one in the home folder holds settings for all workspaces, so it does not mark one either.
function isWorkspaceRoot(dir) {
  const hasDb = (storage) => existsSync(join(storage, 'activity.db'));
  if (hasDb(join(dir, DEFAULT_STORAGE_PATH))) return true;
  const hasSettings = ['lep.json', 'lep.local.json'].some((name) => existsSync(join(dir, '.anytime/trail', name)));
  return dir !== homedir() && hasSettings && hasDb(storagePath(dir));
}

function* candidateRoots(cwd) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    yield dir;
    if (dirname(dir) === dir) break;
  }
  try {
    const args = ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'];
    yield dirname(execFileSync(resolveGit(), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  } catch {
    // not a git repository: the folders above are the only candidates
  }
}

function findWorkspaceRoot(cwd) {
  for (const dir of candidateRoots(cwd)) if (isWorkspaceRoot(dir)) return dir;
  return '';
}

function findServerUrl(cwd) {
  if (process.env.ANYTIME_TRAIL_PORT) return 'http://127.0.0.1:' + process.env.ANYTIME_TRAIL_PORT;
  const root = findWorkspaceRoot(cwd);
  const endpoint = root && readJson(join(storagePath(root), 'trail-server.json'));
  return endpoint && isLocalHttpUrl(endpoint.url) && isAlive(endpoint.pid, endpoint.startTime) ? endpoint.url : '';
}

const wantsRoot = process.argv[2] === '--root';
const cwd = process.argv[wantsRoot ? 3 : 2] || process.cwd();
process.stdout.write(wantsRoot ? findWorkspaceRoot(cwd) : findServerUrl(cwd));
`;

// lib/post-to-trail.sh — 上で決めた宛先へ 1 件送る。宛先が無ければ送らない。
const POST_TO_TRAIL_LIB = `# post-to-trail.sh — post_to_trail <cwd> <api-path> <json>
# Returns 0 only when the Trail server that has this folder's database open accepted the request.
post_to_trail() {
  local url
  url=$(node ~/.claude/scripts/lib/trail-server-url.cjs "\$1" 2>/dev/null)
  [ -z "\$url" ] && return 1
  curl -f -m 3 -s -X POST "\$url\$2" \\
    -H "Content-Type: application/json" \\
    -d "\$3" > /dev/null 2>&1
}
`;

// token-budget.sh — 消費量の再計算を頼む即時通知。DB へ残す記録ではないため spool には載せない。
const TOKEN_BUDGET_SCRIPT = `#!/bin/bash
read -r -d '' STDIN_DATA || true
SESSION_ID=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).session_id||'')}catch{}})" 2>/dev/null)
[ -z "\$SESSION_ID" ] && exit 0
CWD=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).cwd||'')}catch{}})" 2>/dev/null)
[ -z "\$CWD" ] && CWD="\$PWD"
. ~/.claude/scripts/lib/post-to-trail.sh
post_to_trail "\$CWD" /api/trail/token-budget "{\\"sessionId\\":\\"\$SESSION_ID\\"}"
exit 0
`;

// lib/stop-hook-spool.sh — フック記録（flight-review / safe-point / user-feedback）のスプール追記。
// 旧方式（デーモンへ curl 直接 POST・失敗を || true で握りつぶし）はデーモン停止中の記録を
// 痕跡なく全損した（2026-07-22〜24 / 07-31 実測）。emergency spool（Phase 5 S2）と同じ
// at-least-once 方式: `<git-common-dir>/anytime/stop-hook-spool.jsonl` へ 1 行追記し、
// trail 拡張（stopHookSpoolDrain）が定期 drain して既存 API へ POST する。
// 追記失敗・滞留上限は同ディレクトリの stop-hook.log へ時刻付きで残す（silent 破棄禁止）。
// 行の形式は agent-core の StopHookSpoolEvent（{kind, payload}）と同一に保つ。
const STOP_HOOK_SPOOL_LIB = `# stop-hook-spool.sh — append one hook record to <git-common-dir>/anytime/stop-hook-spool.jsonl
# sourced by safe-point.sh / flight-review.sh / user-feedback.sh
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

# record_hook_event <cwd> <json-line> <api-path>
# The extension drains the spool of the workspace it has open, so that repository comes first; <cwd>
# may be a nested repository or a submodule the extension does not know about. A workspace outside git
# has no spool: send directly, and if that fails keep the record in the spool of <cwd>
# (it is picked up only if that repository is listed in gitRoots of lep.json).
record_hook_event() {
  local cwd="\$1" line="\$2" root payload
  root=$(node ~/.claude/scripts/lib/trail-server-url.cjs --root "\$cwd" 2>/dev/null)
  spool_stop_hook_event "\${root:-\$cwd}" "\$line" && return 0
  payload=$(node -e "process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).payload))" "\$line")
  . ~/.claude/scripts/lib/post-to-trail.sh
  post_to_trail "\$cwd" "\$3" "\$payload" || spool_stop_hook_event "\$cwd" "\$line"
}
`;

// safe-point.sh — Stop フック（セッション終了）で HEAD をセーフポイントとしてスプールへ記録する。
// Phase 5 S1 (Emergency Protocol)。git repo 外・detached HEAD は silent skip（常に exit 0）。
// 記録先の選び方は record_hook_event が持つ。
const SAFE_POINT_SCRIPT = `#!/bin/bash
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
record_hook_event "\$CWD" "\$LINE" /api/trail/safe-points
exit 0
`;

// flight-review.sh — Stop フック（セッション終了）でデブリーフ記録をスプールへ書く。
// Phase 6 S1 (Flight Review)。transcript の読取・集計は drain 後のサーバー側
// （computeFlightOutcome）が行い、フックは sessionId / transcriptPath / cwd / endedAt の
// 薄い配線のみ（常に exit 0・fail-open）。
const FLIGHT_REVIEW_SCRIPT = `#!/bin/bash
read -r -d '' STDIN_DATA || true
SESSION_ID=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).session_id||'')}catch{}})" 2>/dev/null)
[ -z "\$SESSION_ID" ] && exit 0
TRANSCRIPT_PATH=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).transcript_path||'')}catch{}})" 2>/dev/null)
CWD=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).cwd||'')}catch{}})" 2>/dev/null)
[ -z "\$CWD" ] && CWD="\$PWD"
ENDED_AT=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
LINE=$(node -e "process.stdout.write(JSON.stringify({kind:'flight_review',payload:{sessionId:process.argv[1],transcriptPath:process.argv[2]||'',cwd:process.argv[3]||'',endedAt:process.argv[4]}}))" "\$SESSION_ID" "\$TRANSCRIPT_PATH" "\$CWD" "\$ENDED_AT")
. ~/.claude/scripts/lib/stop-hook-spool.sh
record_hook_event "\$CWD" "\$LINE" /api/trail/flight-reviews
exit 0
`;

// user-feedback.sh — UserPromptSubmit フック。「前の出力を修正する指示」をプレフィルタで検知した
// 場合だけスプールへ書く（毎プロンプトは書かない）。Phase 6 S2 (User Feedback Logging)。
// 判定の正本は trail-activity の detectUserFeedback（サーバ側で再判定・不一致は破棄）。
// ここのプレフィルタ正規表現はその軽量複製で、パターン変更時は両方を更新する。
// 常に exit 0（fail-open）。
const USER_FEEDBACK_SCRIPT = `#!/bin/bash
read -r -d '' STDIN_DATA || true
LINE=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{const o=JSON.parse(d);const p=String(o.prompt||'');const sid=String(o.session_id||'');if(!sid||!p)return;const jp=/やり直|やりなおし|違う|違います|ではなく|戻して|間違/;const latin=/\\brevert\\b/i;if(!jp.test(p)&&!latin.test(p))return;process.stdout.write(JSON.stringify({kind:'user_feedback',payload:{sessionId:sid,occurredAt:new Date().toISOString(),prompt:p.slice(0,1000)}}))}catch{}})" 2>/dev/null)
[ -z "\$LINE" ] && exit 0
CWD=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).cwd||'')}catch{}})" 2>/dev/null)
[ -z "\$CWD" ] && CWD="\$PWD"
. ~/.claude/scripts/lib/stop-hook-spool.sh
record_hook_event "\$CWD" "\$LINE" /api/trail/user-feedback
exit 0
`;

/** Trail 専用フックのスクリプトを `~/.claude/scripts/` へ配置する。 */
function writeTrailHookScripts(): void {
  writeScript('lib/trail-server-url.cjs', TRAIL_SERVER_URL_LIB);
  writeScript('lib/post-to-trail.sh', POST_TO_TRAIL_LIB);
  writeScript('lib/stop-hook-spool.sh', STOP_HOOK_SPOOL_LIB); // safe-point / flight-review / user-feedback が source
  writeScript('token-budget.sh', TOKEN_BUDGET_SCRIPT);
  writeScript('safe-point.sh', SAFE_POINT_SCRIPT);
  writeScript('flight-review.sh', FLIGHT_REVIEW_SCRIPT);
  writeScript('user-feedback.sh', USER_FEEDBACK_SCRIPT);
  removeObsoleteScript('trail-token-budget.sh'); // 旧名（token-budget.sh へリネーム）の孤児を掃除
}

const STOP_HOOKS: ReadonlyArray<{ script: string; command: string }> = [
  { script: 'token-budget.sh', command: '~/.claude/scripts/token-budget.sh' },
  { script: 'safe-point.sh', command: 'bash ~/.claude/scripts/safe-point.sh' },
  { script: 'flight-review.sh', command: 'bash ~/.claude/scripts/flight-review.sh' },
];

/**
 * Trail 専用フックを settings へ登録する（引数を直接変更する）。
 * 同じスクリプトの既存エントリは置き換えるため、旧版の Agent 拡張（2.0.x 以前）が登録していても 1 本ずつになる。
 */
function registerTrailHooks(settings: ClaudeSettings): void {
  settings.hooks ??= {};
  // 旧名 trail-token-budget.sh のエントリも外す（旧スクリプトは削除されるため、
  // 残すと存在しないパスを指す stale フックになる）。
  let stop = removeHooksByScript(settings.hooks.Stop ?? [], 'trail-token-budget.sh');
  for (const { script, command } of STOP_HOOKS) {
    stop = upsertHookByScript(stop, script, { hooks: [{ type: 'command', command, timeout: 10 }] });
  }
  settings.hooks.Stop = stop;

  settings.hooks.UserPromptSubmit = upsertHookByScript(
    settings.hooks.UserPromptSubmit ?? [],
    'user-feedback.sh',
    { hooks: [{ type: 'command', command: 'bash ~/.claude/scripts/user-feedback.sh', timeout: 5 }] },
  );
}

/**
 * Trail 拡張の起動時に呼ぶ入口。スクリプトの配置と settings.json への登録を行う。
 * `~/.claude` が無い・settings.json が壊れている場合は何も変更せず false を返す。
 * 書き込みの失敗は例外のまま呼び出し側へ渡す（スクリプトの無い登録を残さない）。
 */
export function setupTrailHooks(): boolean {
  if (!fs.existsSync(CLAUDE_DIR)) return false;
  const settings = readClaudeSettings();
  if (!settings) return false;

  writeTrailHookScripts();
  registerTrailHooks(settings);
  writeClaudeSettings(settings);
  return true;
}
