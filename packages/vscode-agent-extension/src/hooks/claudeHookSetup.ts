import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  CLAUDE_DIR,
  type HookEntry,
  type HookHandler,
  readClaudeSettings,
  removeHookHandlers,
  removeHooksByScript,
  removeObsoleteScript,
  upsertHookByScript,
  writeClaudeSettings,
  writeScript,
} from './claudeHookFiles';

// ---------------------------------------------------------------------------
// Hook scripts
// ---------------------------------------------------------------------------

// commit-tracker.sh — Bash ツール後に git commit を検出し agent-status ワーカーへ通知する。
// 旧実装の git-state ファイル + trail サーバ /api/message-commits を廃止し、agent-status DB に一本化。
// 前回の実行より後のコミット操作を、HEAD の reflog で数えて POST /commit する。2 点間の差分件数で
// 数えると、ブランチ切替や pull で入った他人のコミットまで加わる。
// reflog は worktree ごとに別なので、前回の HEAD も worktree ごとに <git-common-dir>/anytime/commit-heads/<sessionId> へ
// 覚える。1 つだけ覚えると、worktree を行き来するたびに数え直す。
// ワーカー未起動（agent-worker.json 無し / 接続失敗）なら何もせず exit 0（記録欠落許容）。
function commitTrackerScriptContent(): string {
  return `#!/usr/bin/env bash
# commit-tracker.sh — detect git commits after Bash tool use and notify agent-status worker
set -eu

read -r -d '' STDIN_DATA || true
SESSION_ID=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).session_id||'')}catch{}})")
CWD=$(echo "\$STDIN_DATA" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(d).cwd||process.cwd())}catch{}})")
[ -z "\$SESSION_ID" ] && exit 0

# ワーカー接続情報を cwd 相対 walk-up で解決（未起動/非 Trail なら exit 0）
. ~/.claude/scripts/lib/agent-home.sh
AGENT_HOME="\${AGENT_HOME:-}"
if [ -z "\$AGENT_HOME" ]; then AGENT_HOME="$(resolve_agent_home "\$CWD" || true)"; fi
[ -z "\$AGENT_HOME" ] && exit 0
WORKER_JSON="\${AGENT_HOME}/agent-worker.json"
[ -f "\$WORKER_JSON" ] || exit 0
# 接続先は記録の url でなく loopback と記録ポートから作る（トークンを他のホストへ送らない）
# パスは argv で渡す。スクリプトの文字列へ埋めると、単一引用符を含むパスが JavaScript として解釈される
URL=$(node -e "try{const p=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).port;if(Number.isInteger(p)&&p>=1&&p<=65535)process.stdout.write('http://127.0.0.1:'+p)}catch{}" "\$WORKER_JSON")
[ -z "\$URL" ] && exit 0
TOKEN=$(node -e "try{process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).token||'')}catch{}" "\$WORKER_JSON")

CURRENT=$(cd "\$CWD" && git rev-parse HEAD 2>/dev/null || true)
[ -z "\$CURRENT" ] && exit 0

case "\$SESSION_ID" in *[!A-Za-z0-9_-]*) exit 0 ;; esac
COMMON_DIR=$(cd "\$CWD" && cd "$(git rev-parse --git-common-dir)" && pwd -P || true)
GIT_DIR_ABS=$(cd "\$CWD" && cd "$(git rev-parse --git-dir)" && pwd -P || true)
if [ -z "\$COMMON_DIR" ] || [ -z "\$GIT_DIR_ABS" ]; then exit 0; fi
export GIT_DIR_ABS
STATE_DIR="\${COMMON_DIR}/anytime/commit-heads"
STATE="\${STATE_DIR}/\${SESSION_ID}"
NOW=$(date +%s)

# 状態ファイル: 1 行目は前回の実行時刻、以降は「HEAD のハッシュ git ディレクトリ」
SINCE=""
LAST=""
if [ -f "\$STATE" ]; then
  SINCE=$(head -n 1 "\$STATE")
  LAST=$(awk 'NR > 1 { hash = \$1; sub(/^[^ ]+ /, ""); if (\$0 == ENVIRON["GIT_DIR_ABS"]) { print hash; exit } }' "\$STATE")
fi

COUNT=0
HASH=""
COMMITTED_AT=""
if [ -n "\$SINCE" ] && [ "\$LAST" != "\$CURRENT" ]; then
  # 新しい順に並ぶ。前回の HEAD まで、初めて入る worktree では前回の実行時刻までを数える。
  # 前回の HEAD が reflog に無ければ、どこから数えるか決められないため 0 件とする。
  # pull のマージコミットは数えない
  MADE=$(cd "\$CWD" && git log -g --date=unix --format='%H %gd %gs' HEAD 2>/dev/null | awk -v last="\$LAST" -v since="\$SINCE" '
    last != "" && \$1 == last { found = 1; exit }
    {
      hash = \$1
      at = \$2
      gsub(/[^0-9]/, "", at)
      if (last == "" && at + 0 < since + 0) exit
      sub(/^[^ ]+ [^ ]+ /, "")
      if (/^(commit|cherry-pick|revert|am)( \\([^)]*\\))?:/ || /^merge .*: Merge made by/) {
        if (count++ == 0) newest = hash
      }
    }
    END { if ((found || last == "") && count > 0) print count, newest; else print 0 }
  ' || echo 0)
  COUNT="\${MADE%% *}"
  if [ "\$COUNT" != "0" ]; then HASH="\${MADE#* }"; fi
fi
if [ -n "\$HASH" ]; then
  COMMITTED_AT=$(cd "\$CWD" && git log -1 --format=%cI "\$HASH" 2>/dev/null | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{process.stdout.write(new Date(d.trim()).toISOString())}catch{}})" || true)
fi

# POST /commit（COUNT=0 でも last_head を更新）
PAYLOAD=$(node -e "const c=Number(process.argv[1])||0;const o={sessionId:process.argv[2],lastHead:process.argv[3],count:c};if(c>0){o.commitHash=process.argv[4];o.committedAt=process.argv[5]}process.stdout.write(JSON.stringify(o))" "\$COUNT" "\$SESSION_ID" "\$CURRENT" "\$HASH" "\$COMMITTED_AT")
curl -sf -m 2 -X POST "\${URL}/api/agent-status/commit" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer \${TOKEN}" \\
  -d "\$PAYLOAD" > /dev/null 2>&1 || exit 0

# 届いた分だけ進める。届かなければ、次の実行でもう一度数える
mkdir -p "\$STATE_DIR" 2>/dev/null || exit 0
find "\$STATE_DIR" -type f -mtime +14 -delete 2>/dev/null || true
TMP="\${STATE}.$$"
{
  echo "\$NOW"
  echo "\$CURRENT \$GIT_DIR_ABS"
  if [ -f "\$STATE" ]; then
    awk 'NR > 1 { line = \$0; sub(/^[^ ]+ /, ""); if (\$0 != ENVIRON["GIT_DIR_ABS"]) print line }' "\$STATE"
  fi
} > "\$TMP" 2>/dev/null && mv -f "\$TMP" "\$STATE" 2>/dev/null || rm -f "\$TMP"
exit 0
`;
}

// handoff-inject.sh — UserPromptSubmit フック。「新セッションへ引き継ぎ」で起動したセッションの
// 先頭で、引き継ぎを一度だけ additionalContext として注入する。
// - 注入対象は環境変数 HANDOFF_PATH のファイルだけ。最新のファイルを探して渡すと、無関係な
//   セッションが先に受け取り、本来の相手には届かない
// - rename に成功した 1 プロセスだけが注入（二重注入防止）
// - GC: 14 日より古い handoff を削除
function handoffInjectScriptContent(): string {
  return `#!/usr/bin/env bash
# handoff-inject.sh — inject the handoff named by HANDOFF_PATH once on first prompt, then consume
set -eu

# 入力は使わないが読み切る。読まずに終わると、書き込む側が EPIPE になることがある
cat > /dev/null

# Windows のパス区切りを揃える
FILE="\${HANDOFF_PATH:-}"
FILE="\${FILE//\\\\//}"
# GC と rename を引き継ぎフォルダの中に限る
case "\$FILE" in
  */../*) exit 0 ;;
  */.anytime/agent/handoff/*.md) ;;
  *) exit 0 ;;
esac
[ -f "\$FILE" ] || exit 0

find "$(dirname "\$FILE")" -maxdepth 1 -name "*.md*" -mtime +14 -delete 2>/dev/null || true

# アトミックに消費してから注入（rename 成功者のみ注入＝二重注入防止）
CONSUMED="\${FILE}.consumed"
mv "\$FILE" "\$CONSUMED" 2>/dev/null || exit 0

node -e "const fs=require('fs');let c='';try{c=fs.readFileSync(process.argv[1],'utf8')}catch{process.exit(0)}process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:c}}))" "\$CONSUMED"
exit 0
`;
}

// lib/agent-home.sh — bash 用の walk-up リゾルバ。commit-tracker が source する。
// resolve_agent_home <start_dir>: 最寄りの .anytime/agent を stdout に。見つからなければ非0（何も出力しない）。
const AGENT_HOME_LIB = `# agent-home.sh — resolve nearest .anytime/agent by walking up from a start dir.
# sourced by commit-tracker.sh
# resolve_agent_home <start_dir> : prints "<dir>/.anytime/agent" to stdout, or returns non-zero.
resolve_agent_home() {
  local dir="\$1"
  [ -z "\$dir" ] && dir="\$PWD"
  local stop="\${HOME:-/}"
  while [ -n "\$dir" ] && [ "\$dir" != "/" ]; do
    if [ -f "\$dir/.anytime/agent/agent-worker.json" ]; then
      printf '%s' "\$dir/.anytime/agent"; return 0
    fi
    [ "\$dir" = "\$stop" ] && break
    dir="$(dirname "\$dir")"
  done
  return 1
}
`;

// agent-status-report.mjs — 5 本の inline node hook を集約したレポータ。
// settings.json からは絶対パス無しの `node ~/.claude/scripts/agent-status-report.mjs <mode>` で呼ばれ、
// hook stdin の cwd を起点に walk-up で最寄りワーカーを解決して /api/agent-status/edit へ POST する。
function agentStatusReportContent(): string {
  return `#!/usr/bin/env node
// agent-status-report.mjs — 2 つの役割を持つ。
//   1) airspace ゲート: 並行セッションの衝突を判定し、stdout に判定 JSON を出す。
//      判定ロジックは <git-common-dir>/anytime/airspace.cjs（agent 拡張が配置）に置く。
//      **ワーカーにも DB にも VS Code にも依存しない**ため、VS Code 停止中でも動く。
//   2) agent-status ワーカーへの編集/実行状況の POST（Agent マッピング UI 用。従来どおり）。
// mode: edit-start | edit-end | bash-start | bash-end | planned | session-start | gate | loop-check
//       | judgment-log-check
//
// **stdout は判定 JSON 専用**。ログは必ず stderr へ出す（stdout を汚すと Claude Code の
// JSON パースが壊れ、フックが機能しなくなる）。
// 失敗は常に fail-open（判定を出さずツール実行を通す）。事故防止機構が作業を止める方が有害。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

// プランの置き場所は環境ごとに違うため、絶対パスでなくフォルダ名で見分ける。
const PLAN_FILE = /[\\\\/]plans?[\\\\/](?:.*[\\\\/])?[^\\\\/]+\\.md$/i;
const CHANGE_TARGET_HEADING = '## 変更対象ファイル';
const WORKER_TIMEOUT_MS = 1500;

// セッションのプロセスの特定と生存判定は /proc に依る（Linux・WSL）。
const HAS_PROCFS = fs.existsSync('/proc/self/stat');

function warn(message) {
  process.stderr.write(\`[airspace] \${message}\\n\`);
}

function readStdin() {
  return new Promise((resolve) => {
    let d = '';
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (d += c));
    process.stdin.on('end', () => resolve(d));
  });
}

// Git Bash / MSYS 形式（/c/dev/x）を Windows のネイティブパス（C:\\\\dev\\\\x）へ直す。
// Bash ツールで cd した後のセッションは hook 入力の cwd がこの形式になり、Windows の path.join は
// \\\\c\\\\dev\\\\x… を作って存在しないパスを見る（ワーカー未検出・worktree 不一致で一覧から消える）。
// win32 以外は変換しない。Linux / macOS / WSL の /c/... は実在し得る正規のパスのため。
function toNativePath(p, platform = process.platform) {
  if (platform !== 'win32') return p;
  const m = /^\\/([a-zA-Z])(\\/.*)?$/.exec(p);
  if (!m) return p;
  return m[1].toUpperCase() + ':' + (m[2] || '/').replace(/\\//g, '\\\\');
}

// startDir から親方向へ walk-up し、最初に見つかった .anytime/agent/agent-worker.json を採用する。
// \\$HOME / FS ルートで打ち切る。見つからなければ null。
function resolveWorker(startDir) {
  let dir = startDir;
  const stop = process.env.HOME || '/';
  for (let i = 0; i < 64; i++) {
    try {
      const w = JSON.parse(
        fs.readFileSync(path.join(dir, '.anytime/agent/agent-worker.json'), 'utf8'),
      );
      // 接続先は記録の url でなく loopback と記録ポートから作る（トークンを他のホストへ送らない）。
      if (w && Number.isInteger(w.port) && w.port >= 1 && w.port <= 65535) {
        return { url: 'http://127.0.0.1:' + w.port, token: w.token || '', root: dir };
      }
    } catch {
      // このディレクトリには無い。親を辿る。
    }
    if (dir === stop || dir === '/') break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

let gitExecutable;

// git を絶対パスへ解決する。コマンド名だけで起動すると、Windows はカレントディレクトリを
// PATH より先に探すため、リポジトリ直下に置かれた git.exe を実行してしまう。
// process-core の resolveGitExecutable と同じ規則（このスクリプトは単体で動くため import できない）。
function resolveGit() {
  if (gitExecutable !== undefined) return gitExecutable;
  const override = process.env.ANYTIME_GIT_PATH;
  if (override) {
    if (!path.isAbsolute(override)) throw new Error('ANYTIME_GIT_PATH must be an absolute path');
    return (gitExecutable = override);
  }
  const names = process.platform === 'win32' ? ['git.com', 'git.exe'] : ['git'];
  for (const entry of (process.env.PATH || '').split(path.delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    // 空要素・相対要素は cwd を指すため候補にしない。
    if (!path.isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        if (fs.statSync(candidate).isFile()) return (gitExecutable = candidate);
      } catch {
        // この候補には無い。次を探す（正常系）。
      }
    }
  }
  throw new Error('git executable not found in PATH (absolute entries only)');
}

function gitOut(args, cwd) {
  try {
    return execFileSync(resolveGit(), args, {
      cwd,
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch (err) {
    // 非 Git ディレクトリ・detached HEAD 等。ゲートを無効化する（fail-open）。
    warn(\`git \${args.join(' ')} failed in \${cwd}: \${err.message}\`);
    return '';
  }
}

function safeBranch(cwd) {
  return gitOut(['branch', '--show-current'], cwd);
}

// 判定ロジックは git の common dir 配下に置く。common dir は全 worktree から共有され、
// git の管理対象外なので、worktree ごとに分裂せず、コミットもされない。
function loadAirspace(cwd) {
  const common = gitOut(['rev-parse', '--git-common-dir'], cwd);
  if (!common) return null;
  const abs = path.isAbsolute(common) ? common : path.resolve(cwd, common);
  const dir = path.join(abs, 'anytime');
  const modulePath = path.join(dir, 'airspace.cjs');
  if (!fs.existsSync(modulePath)) return null; // 拡張が未配置 → ゲート無効（fail-open）
  try {
    const req = createRequire(import.meta.url);
    return { api: req(modulePath), dir };
  } catch (err) {
    warn(\`failed to load \${modulePath}: \${err.message}\`);
    return null;
  }
}

function toPreToolUse(verdict) {
  if (verdict.kind === 'deny') {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: verdict.reason,
      },
    };
  }
  if (verdict.kind === 'warn') {
    // permissionDecision は付けない。'allow' を返すと通常の許可確認まで省略され、警告しただけの
    // ツール呼び出しが自動承認される。許可判定は Claude Code の既定に任せる。
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: verdict.reason,
      },
    };
  }
  return null;
}

// Kill Switch の判定。発動中でこのセッションを止めるなら deny の判定、それ以外は null。
// 全セッションの停止と、このセッションに限った停止（ループ検知）の両方を見る。
// 旧バンドル（readActiveEmergency 未搭載）は全セッションの停止だけを見る。関数が無ければ skip（fail-open）。
function emergencyVerdict(api, dir, sessionId) {
  if (typeof api.readEmergencyState !== 'function' || typeof api.evaluateEmergencyGate !== 'function') return null;
  const state =
    typeof api.readActiveEmergency === 'function'
      ? api.readActiveEmergency(dir, sessionId || undefined)
      : api.readEmergencyState(dir);
  const verdict = api.evaluateEmergencyGate(state, dir, sessionId || undefined);
  return verdict.kind === 'deny' ? verdict : null;
}

// クレームを更新し、衝突判定を返す。判定不能なら null（fail-open）。
function airspaceVerdict(mode, input, cwd) {
  const loaded = loadAirspace(cwd);
  if (loaded === null) return null;
  const { api, dir } = loaded;

  // Kill Switch（Phase 5 S1）: 発動中は airspace 判定より先に全変更系ツールを遮断する。
  // ANYTIME_AIRSPACE=off（airspace 衝突ゲートの脱出口）より前に評価する。緊急停止が
  // 環境変数 1 つで無効化されては Kill Switch の意味がないため、解除経路は
  // VS Code コマンドまたは台帳削除のみに限定する（cross-review 指摘の是正）。
  // 旧バンドル（関数未搭載）は skip（fail-open・後方互換）。
  if (mode === 'edit-start' || mode === 'bash-start') {
    const emergency = emergencyVerdict(api, dir, input.session_id);
    if (emergency !== null) return toPreToolUse(emergency);
  }

  // airspace（並行セッション衝突）ゲートのみの無効化スイッチ。Kill Switch には効かない。
  if (process.env.ANYTIME_AIRSPACE === 'off') return null;

  // /proc の無い OS（Windows・macOS）ではセッションのプロセスを特定できず、衝突ゲートは働かない。
  // 探しに行くと毎回失敗し、常に出る警告が本物の失敗を埋もれさせるため、探さずに黙って抜ける。
  if (!HAS_PROCFS) return null;
  const claudePid = api.findClaudePid(process.pid);
  if (claudePid === null) {
    warn('claude process not found in /proc ancestry; gate disabled');
    return null;
  }
  const starttime = api.readProcessStartTime(claudePid);
  if (starttime === null) return null;

  const worktree = gitOut(['rev-parse', '--show-toplevel'], cwd);
  if (!worktree) return null;

  const sessionId = input.session_id || '';
  // file は「今まさに編集中」のみを表す。編集履歴を残すと、過去に触ったファイルで誤警告が出続ける。
  const editing = mode === 'edit-start';
  const file = (editing && input.tool_input && input.tool_input.file_path) || '';

  // bypassPermissions 運用では「ファイル変更は sed・ヒアドキュメント・短いスクリプトで」と
  // ハーネスが指示するため edit-start が一度も発火せず、file は常に空文字のままになる。
  // それだけを見ていると同一ファイル衝突ゲートは原理的に発火しない（2026-08-18 実測: 生存
  // 3 セッション全員が file:""）。bash-start では書き込み対象をコマンドから推定して埋める。
  // 旧バンドル（関数未搭載）は skip（fail-open・後方互換）。
  const bashCommand = (input.tool_input && input.tool_input.command) || '';
  const files =
    mode === 'bash-start' && typeof api.parseBashWriteTargets === 'function'
      ? api.parseBashWriteTargets(bashCommand, cwd)
      : [];

  try {
    api.writeClaim(dir, {
      sessionId,
      pid: claudePid,
      starttime,
      worktree,
      branch: safeBranch(cwd),
      file,
      files,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    warn(\`writeClaim failed: \${err.message}\`);
    return null;
  }

  // 自分自身（同一セッション・同一プロセス）は必ず除外する。単独作業では発火してはならない。
  const live = api.listLiveClaims(dir, sessionId, claudePid);
  if (live.length === 0) return null;

  if (mode === 'bash-start') {
    // cwd を渡す。git worktree remove ../wt のような相対パス指定は cwd 基準で解決する必要がある。
    const gitVerdict = api.evaluateBashGate(bashCommand, live, worktree, cwd);
    if (gitVerdict.kind !== 'pass') return toPreToolUse(gitVerdict);
    // 破壊的 git でなくても、他セッションが書いているファイルへ Bash で書き込むなら衝突する。
    if (files.length === 0 || typeof api.evaluateWriteConflict !== 'function') return null;
    return toPreToolUse(api.evaluateWriteConflict(files, live));
  }
  if (mode === 'edit-start') {
    return toPreToolUse(api.evaluateEditGate(file, live));
  }
  if (mode === 'session-start') {
    const verdict = api.evaluateSessionStartGate(live, worktree);
    if (verdict.kind !== 'advise') return null;
    return {
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: verdict.reason,
      },
    };
  }
  return null;
}

// 判断ログ（log.md）: 指示（タスク）・判断・承認の入口（spec 31.trail/24 FR-JL-10）。
//
// Trail はタスクの log.md（<docsRoot>/records/tasks/<TASK-ID>/log.md）を取り込んで指示・判断を作る。
// MCP の指示宣言ツールは削除した。SessionStart でこのセッションの ID 付きで書き方を案内し、
// Stop で書き忘れを警告する（§6.2 pre-mortem: 書き忘れは何も表示されないため）。
//
// tasks ディレクトリの解決は trail-caravan-book の resolveJudgmentLogTasksDir と同じ優先順
// （env MEMORY_CORE_JUDGMENT_LOG_DIR > <gitRoot>/CLAUDE.md の "- docsRoot:" 行 > <gitRoot>/docs。
// worktree では本体の gitRoot）。一致は taskRecordsDirContract.test.ts が確かめる。
// フックは拡張のバンドルを読めないため複製する。lep.json の docsRoot は読まない（daemon の設定で、
// フックからは場所が分からない）。
const JUDGMENT_LOG_DIR_ENV = 'MEMORY_CORE_JUDGMENT_LOG_DIR';
// 書式は拡張が配るスキルの参照ファイルに置く。利用者の文書（docsRoot）の構成に依存させない
// （文書の移動で案内が切れ、文書を持たないワークスペースでは最初から指す先が無いため）。
const JUDGMENT_LOG_FORMAT_DOC = '.claude/skills/anytime-dev-cycle/references/judgment-log.md';
const DOCS_ROOT_LINE = /^- docsRoot:[ \\t]*(\\S.*)$/m;
// Stop で見る log.md の更新時刻の窓。tasks は docsRoot 全体で数十件なので、全件を読むより
// 「このセッション中に書いたはずのもの」へ絞る方が安い。2 日を超える長いセッションは誤警告になり得る。
const JUDGMENT_LOG_RECENT_MS = 2 * 24 * 60 * 60 * 1000;
// session_id はマーカーのファイル名に使うため、区切り文字を含む値は扱わない。
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function findGitRoot(startDir) {
  let dir = startDir;
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** git worktree なら本体リポジトリのルートを返す（Trail は記録を本体から取り込む）。それ以外は dir のまま。 */
function mainWorktreeRoot(dir) {
  try {
    const dotGit = path.join(dir, '.git');
    if (fs.statSync(dotGit).isDirectory()) return dir;
    const m = /^gitdir:\\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
    if (!m) return dir;
    const gitdir = path.resolve(dir, m[1].trim());
    const commondirFile = path.join(gitdir, 'commondir');
    if (!fs.existsSync(commondirFile)) return dir;
    const commonDir = path.resolve(gitdir, fs.readFileSync(commondirFile, 'utf8').trim());
    return path.basename(commonDir) === '.git' ? path.dirname(commonDir) : dir;
  } catch (err) {
    warn('resolve main worktree of ' + dir + ' failed: ' + err.message);
    return dir;
  }
}

/** { tasksDir } を返す。git 外なら null。 */
function resolveJudgmentLogTasksDir(cwd) {
  const fromEnv = process.env[JUDGMENT_LOG_DIR_ENV];
  if (fromEnv) return { tasksDir: fromEnv };
  const foundRoot = findGitRoot(cwd);
  if (foundRoot === null) return null;
  const gitRoot = mainWorktreeRoot(foundRoot);
  let docsRoot = null;
  const claudeMd = path.join(gitRoot, 'CLAUDE.md');
  if (fs.existsSync(claudeMd)) {
    try {
      const m = DOCS_ROOT_LINE.exec(fs.readFileSync(claudeMd, 'utf8'));
      const value = m && m[1].trim();
      if (value) docsRoot = path.isAbsolute(value) ? value : path.resolve(gitRoot, value);
    } catch (err) {
      warn('read ' + claudeMd + ' failed: ' + err.message);
    }
  }
  return { tasksDir: path.join(docsRoot ?? path.join(gitRoot, 'docs'), 'records', 'tasks') };
}

/**
 * 書式の参照ファイルの場所。配置済みなら絶対パス、無ければリポジトリルートからの相対表記を返す。
 * スキルは gitignore の対象で worktree には複製されないため、本体の作業ツリーで探す。
 */
function judgmentLogFormatDoc(cwd) {
  const found = findGitRoot(cwd);
  if (found === null) return JUDGMENT_LOG_FORMAT_DOC;
  const placed = path.join(mainWorktreeRoot(found), JUDGMENT_LOG_FORMAT_DOC);
  return fs.existsSync(placed) ? placed : JUDGMENT_LOG_FORMAT_DOC;
}

function judgmentLogPrompt(sessionId, cwd, source) {
  let resolved = null;
  try {
    resolved = resolveJudgmentLogTasksDir(cwd);
  } catch (err) {
    warn('resolve tasks dir failed: ' + err.message);
  }
  // 場所が実在するときだけ具体的なパスを出す。<gitRoot>/docs への縮退先を断定的に示すと、
  // docsRoot 未設定の環境で存在しない場所へ書かせることになる。
  const tasksDir = resolved !== null && fs.existsSync(resolved.tasksDir) ? resolved.tasksDir : '<docsRoot>/records/tasks';
  // 会話の圧縮直後は作業の途中なので出さない（3 行の報告や利用者への質問で作業が止まるため）。
  const resumeSteps = source === 'compact' ? [] : [
    '続きの作業なら、始める前に前回の記録を読んでください（新しいタスクと、レビューなどの検証役のセッションでは読みません）:',
    '1. ' + tasksDir + '/index.md か mcp-trail の list_open_instructions（未完了のタスク）で対象のタスクを選び、log.md の末尾のブロックを読む（全部は読まない。_context.md があればそちらを先に読む）。対象が分からなければ利用者に聞く（非対話の実行では聞かず、分からないことを報告に書く）。',
    '2. 次のアクションが既に済んでいないかと、作業場所（リポジトリ・ブランチ・worktree）が記録と合うかを、git log と実際の状態で確かめる。食い違えば log.md に「訂正」を足す。',
    '3. 現在地・次のアクション・未解決の論点を、3 行で利用者に報告してから始める。',
    '',
  ];
  return [
    'Trail の判断ログ: このセッションの指示・判断は、タスクの log.md に書いてください（Trail はそこから取り込みます）。',
    '場所: ' + tasksDir + '/<TASK-ID>/log.md',
    ...resumeSteps,
    '作業を始めたら、次のブロックを log.md に追記します（時刻は UTC）:',
    '',
    '## YYYY-MM-DD HH:MM 判断ログ',
    '',
    'セッション ID: ' + (sessionId || '<このセッションの ID>'),
    '',
    '- 目的: <指示の 1 行要約>   ← 新しいタスクのときだけ（タスクの最初のブロックに 1 回）',
    '',
    '- 続きの作業なら、既存タスクの log.md に同じ見出しとセッション ID のブロックを足します。',
    '- 承認・決定・却下・訂正・drift 解決・レビュー対処・緊急操作・振り返り訂正・残り・完了の書式: ' + judgmentLogFormatDoc(cwd),
    '- What 承認の前に mcp-trail の evaluate_doctrine_gate で代行の可否を評価し、結果を log.md に「承認」として書きます（このツールは記録しません）。',
  ].join('\\n');
}

/**
 * Stop: このセッション ID の見出しを持つ log.md が無ければ、止めずに警告する（spec 31.trail/24 §6.2）。
 * 警告は 1 セッション 1 回（Stop は毎ターン走るため、毎回出すと読まれなくなる）。
 * 判定できないとき（docsRoot 不明・tasks ディレクトリ無し・読取失敗）は何も出さない（fail-open）。
 * 返り値は stdout へ書く JSON（無ければ null）。
 */
function judgmentLogCheck(input, cwd) {
  const sessionId = (input && input.session_id) || '';
  if (!SESSION_ID_PATTERN.test(sessionId)) return null;
  const resolved = resolveJudgmentLogTasksDir(cwd);
  if (resolved === null || !fs.existsSync(resolved.tasksDir)) return null;

  const marker = path.join(os.tmpdir(), 'anytime-judgment-log-warned', sessionId);
  if (fs.existsSync(marker)) return null;

  const needle = 'セッション ID: ' + sessionId;
  const since = Date.now() - JUDGMENT_LOG_RECENT_MS;
  for (const entry of fs.readdirSync(resolved.tasksDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const logPath = path.join(resolved.tasksDir, entry.name, 'log.md');
    try {
      if (fs.statSync(logPath).mtimeMs < since) continue;
      if (fs.readFileSync(logPath, 'utf8').includes(needle)) return null;
    } catch (err) {
      if (err.code !== 'ENOENT') warn('read ' + logPath + ' failed: ' + err.message);
    }
  }

  try {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, new Date().toISOString());
  } catch (err) {
    // マーカーが書けなくても警告は出す（次のターンも出るだけ）
    warn('write judgment-log marker failed: ' + err.message);
  }
  return {
    systemMessage:
      '判断ログ: このセッション（' + sessionId + '）の見出しが、どのタスクの log.md にもありません（' +
      resolved.tasksDir + '）。書かないと、このセッションの指示・判断は Trail に残りません。' +
      '「## YYYY-MM-DD HH:MM 判断ログ」と「セッション ID: ' + sessionId + '」のブロックを log.md に追記してください。',
  };
}

// Phase 5 S2: ループ検知（PostToolUse・全ツール）。exit code を返す（0=通常 / 2=Mayday 警告）。
// 判定・状態の実装は airspace.cjs バンドル側（agent-core）。ここでは配線のみ行う。
function loopCheck(input, cwd) {
  const loaded = loadAirspace(cwd);
  if (loaded === null) return 0;
  const { api, dir } = loaded;
  // 旧バンドル（関数未搭載）は skip（fail-open・後方互換）。
  if (
    typeof api.toolSignature !== 'function' ||
    typeof api.readLoopState !== 'function' ||
    typeof api.evaluateLoop !== 'function' ||
    typeof api.writeLoopState !== 'function' ||
    typeof api.writeEmergencyState !== 'function'
  ) {
    return 0;
  }
  const toolName = input.tool_name || '';
  if (!toolName) return 0;
  const sessionId = input.session_id || 'unknown';
  const signature = api.toolSignature(toolName, input.tool_input ?? null);
  const result = api.evaluateLoop(api.readLoopState(dir, sessionId), signature);
  api.writeLoopState(dir, sessionId, result.state);
  const verdict = result.verdict;
  if (verdict.kind !== 'warn' && verdict.kind !== 'kill') return 0;

  if (verdict.kind === 'kill') {
    const reason = \`ループ検知: \${toolName} が同一引数で \${verdict.count} 回連続実行されました\`;
    const triggeredAt = new Date().toISOString();
    // 止めるのはこのセッションだけ（airspace.cjs の writeLoopKill が、セッションごとの台帳へ書く）。
    // 旧バンドル（関数未搭載）は従来どおり全セッションを止める。
    let state = { active: true, reason, triggeredBy: 'loop-detector', triggeredAt };
    if (typeof api.writeLoopKill === 'function') {
      state = api.writeLoopKill(dir, { sessionId: input.session_id || '', reason, triggeredAt });
    } else {
      api.writeEmergencyState(dir, state);
    }
    const scoped = !!state.sessionId && typeof api.sessionEmergencyLedgerPath === 'function';
    const scope = scoped ? 'このセッションの' : '';
    const ledger = scoped ? api.sessionEmergencyLedgerPath(dir, state.sessionId) : path.join(dir, 'emergency.json');
    process.stderr.write(
      \`[Mayday] \${reason}。Kill Switch を自動発動しました。以後、\${scope}ツール実行は遮断されます。\` +
        \`解除は VS Code コマンド「Anytime Agent: Kill Switch 解除」または台帳 \` +
        \`\${ledger} の削除です。\\n\`,
    );
    return 2;
  }

  const reason =
    verdict.pattern === 'oscillation'
      ? \`ループ検知: 直近 \${verdict.count} 回のツール呼出が 2 種類の操作の往復になっています\`
      : \`ループ検知: \${toolName} が同一引数で \${verdict.count} 回連続実行されています\`;
  const killAt = typeof api.KILL_CONSECUTIVE === 'number' ? api.KILL_CONSECUTIVE : 10;
  process.stderr.write(
    \`[Mayday] \${reason}。方針を再評価してください（同一呼出が \${killAt} 回連続に達すると \` +
      \`Kill Switch が自動発動します）。\\n\`,
  );
  return 2;
}

// claude CLI プロセスと親シェル（ターミナル）の PID を /proc の祖先から解決する。
// airspace.cjs の findClaudePid と同じ判定（comm が 'claude' で始まる。WSL 相互運用では claude.exe になり得る）。
// 非 Linux（/proc なし）・プロセス消滅時は null（PID なしで続行。ゲートと同じ fail-open）。
function resolvePids() {
  if (!HAS_PROCFS) return null; // Windows・macOS。読みに行くと毎回 ENOENT の警告になる
  let current = process.pid;
  for (let depth = 0; depth < 8; depth += 1) {
    let comm = '';
    let ppid = 0;
    try {
      comm = fs.readFileSync('/proc/' + current + '/comm', 'utf8').trim();
      const stat = fs.readFileSync('/proc/' + current + '/stat', 'utf8');
      // stat は "pid (comm) state ppid ..."。comm 自体に空白・括弧が含まれ得るため右端の ')' から読む。
      ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    } catch (err) {
      warn('resolvePids failed at pid ' + current + ': ' + err.message);
      return null;
    }
    if (comm.startsWith('claude')) {
      // ppid <= 1 は親が init（ターミナル情報なし）。claude PID だけ返す。
      return { pid: current, terminalPid: Number.isFinite(ppid) && ppid > 1 ? ppid : undefined };
    }
    if (!Number.isFinite(ppid) || ppid <= 1) return null;
    current = ppid;
  }
  return null;
}

// mode ごとに /api/agent-status/edit へ送る body を組み立てる。対象外なら null。
function buildBody(mode, input, cwd, root, branch) {
  const sid = input.session_id || '';
  const ts = new Date().toISOString();
  if (mode === 'edit-start' || mode === 'edit-end') {
    const fp = input.tool_input && input.tool_input.file_path;
    if (!fp) return null;
    const pids = resolvePids();
    return {
      sessionId: sid,
      editing: mode === 'edit-start',
      file: fp,
      branch,
      workspacePath: cwd,
      appendEdit: { file: fp, timestamp: ts },
      pid: pids ? pids.pid : undefined,
      terminalPid: pids ? pids.terminalPid : undefined,
    };
  }
  if (mode === 'bash-start' || mode === 'bash-end') {
    const pids = resolvePids();
    return {
      sessionId: sid,
      editing: mode === 'bash-start',
      // file は編集中のファイルだけを表す。省略すると前回編集したファイルが行に残り、
      // Bash の実行中にそのファイルが編集中として扱われる（markdown 拡張がロックする）。
      file: '',
      workspacePath: cwd,
      branch,
      pid: pids ? pids.pid : undefined,
      terminalPid: pids ? pids.terminalPid : undefined,
    };
  }
  if (mode === 'planned') {
    const fp = input.tool_input && input.tool_input.file_path;
    if (!fp || !PLAN_FILE.test(fp)) return null;
    let content = '';
    try {
      content = fs.readFileSync(fp, 'utf8');
    } catch {
      return null;
    }
    const prefix = root.endsWith('/') ? root : root + '/';
    const planned = [];
    let inSection = false;
    for (const line of content.split('\\n')) {
      if (line.trimEnd() === CHANGE_TARGET_HEADING) {
        inSection = true;
        continue;
      }
      if (inSection && line.startsWith('## ')) break;
      if (inSection && line.startsWith('- ')) {
        const s = line.indexOf('\\\`');
        const e = s >= 0 ? line.indexOf('\\\`', s + 1) : -1;
        if (s >= 0 && e > s) planned.push(prefix + line.slice(s + 1, e));
      }
    }
    return { sessionId: sid, plannedEdits: planned };
  }
  return null;
}

async function main() {
  const mode = process.argv[2];
  let input;
  try {
    input = JSON.parse(await readStdin());
  } catch {
    process.exit(0);
  }
  const cwd = toNativePath((input && input.cwd) || process.cwd());

  // Phase 5 S2: 全ツール対象の軽量モード。クレーム更新・ワーカー POST は行わず即 exit する。
  // - gate: PreToolUse（matcher なし）。Kill Switch 台帳だけを見る。S1 の edit-start/bash-start
  //   内評価は Bash/Edit|Write にしか登録されないため、Read 等を含む「全ツール deny」
  //   （要件書 §12.3）はこのモードが成立させる。Bash/Edit の二重評価は無害（同じ台帳を読むだけ）。
  // - loop-check: PostToolUse（matcher なし）。ループ検知 → warn は exit 2 の Mayday 警告、
  //   kill は台帳書込（次のツール呼出から gate が遮断）。失敗は fail-open。
  if (mode === 'gate') {
    try {
      const loaded = loadAirspace(cwd);
      if (loaded !== null) {
        const emergency = emergencyVerdict(loaded.api, loaded.dir, input && input.session_id);
        if (emergency !== null) {
          process.stdout.write(JSON.stringify(toPreToolUse(emergency)));
          process.exit(0);
        }
      }
      // Phase 5 S4: Section Lock 検査（変更系ツールのみ・判定不能は fail-open で pass）。
      if (loaded !== null && typeof loaded.api.evaluateSectionLockGate === 'function') {
        const verdict = loaded.api.evaluateSectionLockGate(
          input && input.tool_name,
          input && input.tool_input,
          cwd,
        );
        if (verdict && verdict.kind === 'deny') {
          process.stdout.write(
            JSON.stringify(toPreToolUse({ kind: 'deny', reason: verdict.reason })),
          );
        } else if (verdict && verdict.kind === 'warn') {
          // tamper は stderr 通知に留め、権限判定は Claude Code の既定に委ねる
          // （cross-review 合意 #7）。
          warn(verdict.reason || 'section lock tamper detected');
        }
      }
    } catch (err) {
      warn(\`gate mode failed: \${err.message}\`);
    }
    process.exit(0);
  }
  // Stop: 判断ログ（log.md）の書き忘れを警告する。exit 0 と systemMessage だけで、停止は妨げない
  // （decision: block を返すと Claude が止まれなくなる）。失敗は fail-open。
  if (mode === 'judgment-log-check') {
    try {
      const out = judgmentLogCheck(input, cwd);
      if (out !== null) process.stdout.write(JSON.stringify(out));
    } catch (err) {
      warn('judgment-log-check failed: ' + err.message);
    }
    process.exit(0);
  }
  if (mode === 'loop-check') {
    let exitCode = 0;
    try {
      exitCode = loopCheck(input, cwd);
    } catch (err) {
      warn(\`loop-check failed: \${err.message}\`);
    }
    process.exit(exitCode);
  }

  // 1) airspace ゲート（ワーカー非依存）
  //
  // SessionStart だけは airspace の判定に関わらず判断ログ（log.md）の案内を必ず出す。
  // airspace は「他セッションと衝突したときだけ」助言するため、そこへ相乗りさせると
  // 単独作業のセッション（大多数）で案内が 1 度も出ない。
  let airspaceReason = null;
  try {
    const verdict = airspaceVerdict(mode, input, cwd);
    if (mode === 'session-start') {
      airspaceReason = (verdict && verdict.hookSpecificOutput && verdict.hookSpecificOutput.additionalContext) || null;
    } else if (verdict !== null) {
      process.stdout.write(JSON.stringify(verdict));
    }
  } catch (err) {
    // ゲートの失敗でツール実行を止めない（fail-open）。
    warn(\`gate failed: \${err.message}\`);
  }

  // 案内は airspace の try の外で組み立てる。中に置くと、クレーム書込や
  // プロセス走査が投げたときに「単独作業でも必ず出す」という意図が黙って崩れる。
  if (mode === 'session-start') {
    const parts = [];
    if (airspaceReason) parts.push(airspaceReason);
    parts.push(judgmentLogPrompt(input && input.session_id, cwd, input && input.source));
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: parts.join('\\n\\n'),
      },
    }));
  }

  // SessionStart はワーカーへ送る状態を持たない。
  if (mode === 'session-start') process.exit(0);

  // 2) agent-status ワーカーへの POST（Agent マッピング UI 用）
  const wk = resolveWorker(cwd);
  if (!wk) {
    warn(\`agent worker not found from \${cwd}; status not reported\`);
    process.exit(0);
  }

  // branch の基点は常に hook の実行 cwd。git worktree/submodule では cwd 側が正しいブランチを返す。
  const branch = safeBranch(cwd);

  const body = buildBody(mode, input, cwd, wk.root, branch);
  if (!body) process.exit(0);

  try {
    // タイムアウト必須。TCP 接続を受けるが応答しないワーカーに対し、素の fetch は
    // 15 秒経っても resolve しないことを実測済み（フックがそのまま待たされる）。
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WORKER_TIMEOUT_MS);
    try {
      await fetch(\`\${wk.url}/api/agent-status/edit\`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: \`Bearer \${wk.token}\`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    warn(\`worker post failed: \${err.message}\`);
  }
}

main();
`;
}

// ワークスペースの .gitignore に `.anytime/` を冪等で追加する（handoff doc の絶対パス・
// 会話由来の ai-title が誤コミットされるのを防ぐ）。失敗はログのみ。
function ensureAnytimeGitignored(workspaceRoot: string): void {
  try {
    const gitignorePath = path.join(workspaceRoot, '.gitignore');
    let content = '';
    try {
      content = fs.readFileSync(gitignorePath, 'utf8');
    } catch {
      // 無ければ新規作成
    }
    const hasEntry = content
      .split('\n')
      .some((line) => line.trim() === '.anytime/' || line.trim() === '.anytime');
    if (hasEntry) return;
    const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(gitignorePath, `${prefix}.anytime/\n`);
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[agent] Failed to update .gitignore for .anytime/:', err);
    }
  }
}

/**
 * 旧方式1・2 の inline node hook か。登録したコマンドは途中に `"` を含まないので、
 * 引用符が 1 組だけであることを確かめ、利用者が後ろへつなげたコマンドを巻き込まないようにする。
 */
function isLegacyInlineHook(command: string): boolean {
  return (
    /^node -e "[^"]*"$/.test(command) &&
    command.includes('JSON.parse(') &&
    (/[\\/]claude-code-status(?:\.json)?'/.test(command) || command.includes("/api/agent-status/edit'"))
  );
}

/**
 * 旧方式1 の最初期（シェルで編集状態をステータスファイルへ書き込む）の 2 形。
 * 途中に利用者が処理を挟んだコマンドを巻き込まないよう、全文の形で照合する。
 */
const LEGACY_SHELL_HOOKS: readonly RegExp[] = [
  /^echo '\{"editing":(?:true|false),"file":"'\$CLAUDE_FILE_PATH'","timestamp":'\$\(date \+%s000\)'\}' > [^;&|\n]*[\\/]claude-code-status\.json$/,
  /^FP=\$\((?:jq -r '[^']*'|node -e "[^"]*")\); \[ -n "\$FP" \] && echo "\{\\"editing\\":(?:true|false),\\"file\\":\\"\$FP\\",\\"timestamp\\":\$\(date \+%s(?:000|%3N)\)\}" > [^;&|\n]*[\\/]claude-code-status\.json$/,
];

/**
 * agent-status 関連のステータス更新フックを除去する（idempotent 再登録用）。
 * - 旧方式1: ファイル書き込み（claude-code-status）
 * - 旧方式2: 絶対パス固定の inline node hook（POST /api/agent-status/edit を含む）
 * - 新方式: cwd 相対 walk-up の agent-status-report.mjs
 * のいずれも対象にし、次回生成で確実に置換する（重複積み上げ防止・旧世代マイグレーション）。
 */
function removeStatusFileHooks(entries: HookEntry[]): HookEntry[] {
  const legacyRemoved = removeHookHandlers(
    entries,
    (h: HookHandler) =>
      !!h.command && (isLegacyInlineHook(h.command) || LEGACY_SHELL_HOOKS.some((re) => re.test(h.command))),
  );
  return removeHooksByScript(legacyRemoved, 'agent-status-report.mjs');
}

/** この拡張が `~/.claude/scripts` へ置き、settings.json へ登録するスクリプト。 */
const HOOK_SCRIPTS = ['commit-tracker.sh', 'handoff-inject.sh'] as const;

/**
 * 副作用: `~/.claude/settings.json` からこの拡張のフック登録を外し、`~/.claude/scripts` のスクリプトを削除する。
 * 拡張のアンインストール時に呼ぶ。残すと、拡張が無いのに全セッションでフックが動き続け、
 * Kill Switch の発動中なら解除コマンドの無いまま遮断が続く（遮断するのは gate フックだけなので、
 * 登録を外せば台帳 emergency.json が残っていても止まらない）。
 * `~/.claude` が無い・settings.json が壊れている場合は何も変えず false を返す。
 * 登録を外せないままスクリプトだけ消すと、全ツール呼び出しでフックが起動に失敗するため。
 * 同じ理由で、残ったフック（利用者が後ろへ処理をつなげたコマンド等）がまだ参照しているスクリプトは消さない。
 */
export function removeClaudeHooks(): boolean {
  if (!fs.existsSync(CLAUDE_DIR)) return false;
  const settings = readClaudeSettings();
  if (!settings) return false;

  const hooks = settings.hooks ?? {};
  for (const event of Object.keys(hooks) as (keyof typeof hooks)[]) {
    const before = hooks[event] ?? [];
    const after = HOOK_SCRIPTS.reduce(removeHooksByScript, removeStatusFileHooks(before));
    if (after.length > 0) hooks[event] = after;
    else delete hooks[event];
  }
  writeClaudeSettings(settings);

  const remaining = Object.values(hooks).flatMap((entries) =>
    (entries ?? []).flatMap((entry) => (entry.hooks ?? []).map((handler) => handler.command ?? '')),
  );
  const inUse = (script: string): boolean => remaining.some((command) => command.includes(script));
  for (const script of ['agent-status-report.mjs', ...HOOK_SCRIPTS]) {
    if (!inUse(script)) removeObsoleteScript(script);
  }
  // lib/agent-home.sh は commit-tracker.sh と handoff-inject.sh が source する
  if (!HOOK_SCRIPTS.some(inUse)) removeObsoleteScript('lib/agent-home.sh');
  return true;
}

/**
 * Agent 拡張の起動時に呼ぶ入口。廃止済みの Trail 専用フック（safe-point 等 3 本）は
 * Trail 拡張の removeTrailHooks が外すため、ここでは触れない（旧版の Trail 拡張がまだ使っていることがある）。
 */
export function setupClaudeHooks(workspaceRoot?: string): boolean {
  if (!fs.existsSync(CLAUDE_DIR)) {
    return false;
  }

  const settings = readClaudeSettings();
  if (!settings) return false;

  // スクリプトファイルを作成/更新
  try {
    writeScript('lib/agent-home.sh', AGENT_HOME_LIB); // bash walk-up リゾルバ（2 script が source）
    writeScript('agent-status-report.mjs', agentStatusReportContent()); // inline node hook 5 本を集約
    writeScript('commit-tracker.sh', commitTrackerScriptContent());
    writeScript('handoff-inject.sh', handoffInjectScriptContent());
    removeObsoleteScript('session-guard.sh'); // 廃止（全プロジェクトで最新のログを見るため、別セッションの経過時間で警告していた）
  } catch (err) {
    // スクリプト作成失敗はログのみ（フック設定は続行）
    if (process.env.NODE_ENV !== 'test') {
      console.error('[trail] Failed to write hook scripts:', err);
    }
  }

  settings.hooks ??= {};
  settings.hooks.PreToolUse ??= [];
  settings.hooks.PostToolUse ??= [];
  settings.hooks.UserPromptSubmit ??= [];
  settings.hooks.SessionStart ??= [];
  settings.hooks.Stop ??= [];

  // hook は workspace 非依存にする。POST 先の解決は実行時の cwd 相対 walk-up
  // （agent-status-report.mjs / lib/agent-home.sh）に委ね、settings.json には絶対パスを一切焼き込まない。
  // これにより複数 workspace を同時に開いても、各セッションが自 workspace の worker へ正しく届く。

  // Edit|Write・Bash・plan-file の 5 本を単一 mjs（mode 引数で分岐）へ集約する。
  const reportCommand = (mode: string): string =>
    `node ~/.claude/scripts/agent-status-report.mjs ${mode}`;

  // 古い/破損したフックをすべて除去してから登録し直す
  // （旧 claude-code-status ファイル書き込み・旧絶対パス inline node hook・新 mjs のいずれも対象）。
  settings.hooks.PreToolUse = removeStatusFileHooks(settings.hooks.PreToolUse);
  settings.hooks.PostToolUse = removeStatusFileHooks(settings.hooks.PostToolUse);

  // timeout を明示する。未指定時の既定は 600 秒で、フックが詰まるとツール実行がその間待たされる。
  // 他のフック（commit-tracker.sh 等）に倣い 5 秒で切る。
  const REPORT_TIMEOUT_SEC = 5;

  settings.hooks.PreToolUse.push({
    matcher: 'Edit|Write',
    hooks: [{ type: 'command', command: reportCommand('edit-start'), timeout: REPORT_TIMEOUT_SEC }],
  });
  settings.hooks.PostToolUse.push({
    matcher: 'Edit|Write',
    hooks: [{ type: 'command', command: reportCommand('edit-end'), timeout: REPORT_TIMEOUT_SEC }],
  });
  settings.hooks.PostToolUse.push({
    matcher: 'Write',
    hooks: [{ type: 'command', command: reportCommand('planned'), timeout: REPORT_TIMEOUT_SEC }],
  });

  // Bash フック: cwd を workspacePath として記録し、テスト実行中も worktree を特定可能にする
  settings.hooks.PreToolUse.push({
    matcher: 'Bash',
    hooks: [{ type: 'command', command: reportCommand('bash-start'), timeout: REPORT_TIMEOUT_SEC }],
  });
  settings.hooks.PostToolUse.push({
    matcher: 'Bash',
    hooks: [{ type: 'command', command: reportCommand('bash-end'), timeout: REPORT_TIMEOUT_SEC }],
  });

  // Phase 5 S2: 全ツール対象の 2 モード（matcher なし = all tools）。
  // gate は Kill Switch 台帳のみ参照する軽量 PreToolUse（Read 等も遮断対象にする。要件書 §12.3）。
  // loop-check はループ検知の PostToolUse（warn = Mayday 警告 / kill = Kill Switch 自動発動）。
  settings.hooks.PreToolUse.push({
    hooks: [{ type: 'command', command: reportCommand('gate'), timeout: REPORT_TIMEOUT_SEC }],
  });
  settings.hooks.PostToolUse.push({
    hooks: [{ type: 'command', command: reportCommand('loop-check'), timeout: REPORT_TIMEOUT_SEC }],
  });

  // SessionStart フック: 同じ作業ツリーに他の生存セッションがいれば worktree 分離を助言する。
  // 衝突を「起こしてから迎撃する」のではなく「そもそも同じ空域に 2 機を入れない」ための入口ゲート。
  settings.hooks.SessionStart = removeHooksByScript(
    settings.hooks.SessionStart,
    'agent-status-report.mjs',
  );
  settings.hooks.SessionStart.push({
    hooks: [
      { type: 'command', command: reportCommand('session-start'), timeout: REPORT_TIMEOUT_SEC },
    ],
  });

  // Stop フック: このセッションの判断ログ（log.md）が無ければ警告する（spec 31.trail/24 §6.2）。
  // SessionStart の案内と対で同じスクリプトに置く。Stop は Trail 拡張も登録するため、外すのは自分の分だけ。
  // upsert で元の位置を保つ（外して末尾へ足すと、Trail 拡張の登録と起動のたびに順序が入れ替わる）。
  settings.hooks.Stop = upsertHookByScript(settings.hooks.Stop, 'agent-status-report.mjs', {
    hooks: [
      { type: 'command', command: reportCommand('judgment-log-check'), timeout: REPORT_TIMEOUT_SEC },
    ],
  });

  // PostToolUse hook: commit-tracker.sh (agent-status ワーカーへコミット検出を通知)
  // AGENT_HOME 注入は撤去し、script 内の walk-up（lib/agent-home.sh）に解決を委ねる。
  settings.hooks.PostToolUse = removeHooksByScript(settings.hooks.PostToolUse, 'commit-tracker.sh');
  settings.hooks.PostToolUse.push({
    matcher: 'Bash',
    hooks: [{ type: 'command', command: 'bash ~/.claude/scripts/commit-tracker.sh', timeout: 5 }],
  });

  // 廃止した session-guard.sh の登録を外す（スクリプトは上で削除するため、残すと stale フックになる）。
  settings.hooks.UserPromptSubmit = removeHooksByScript(settings.hooks.UserPromptSubmit, 'session-guard.sh');

  // UserPromptSubmit hook: handoff-inject.sh（pending handoff を先頭で一度だけ注入し消費）
  settings.hooks.UserPromptSubmit = upsertHookByScript(
    settings.hooks.UserPromptSubmit,
    'handoff-inject.sh',
    { hooks: [{ type: 'command', command: 'bash ~/.claude/scripts/handoff-inject.sh', timeout: 5 }] },
  );

  // handoff doc・worker state が誤コミットされないよう .anytime/ を .gitignore へ
  if (workspaceRoot) ensureAnytimeGitignored(workspaceRoot);

  writeClaudeSettings(settings);
  return true;
}
