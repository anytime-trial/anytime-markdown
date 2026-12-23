#!/usr/bin/env node
// anytime-dev-cycle プリフライト。
//
// 実行環境の前提（git/develop・docs リポ・スキル完全性・委譲先 CLI 等）と事前調査
// （未完了プラン・git 概況）を検査し、結果を <workspace>/.anytime/dev-cycle-preflight.json
// へ保存する。--if-needed を付けると、有効なマーカーがある間は並行セッションと
// codex CLI を再検査し、その他の環境検査は保存済みの結果を使う。
//
// 使い方（ワークスペースルートで実行）:
//   node .claude/skills/anytime-dev-cycle/preflight.cjs [--if-needed] [--json] [--workspace <dir>] [--docs-root <dir>]
//
// docs リポジトリのルートは --docs-root > <workspace>/CLAUDE.md の「- docsRoot: <path>」定義
// の順で解決する（絶対パスを本スクリプトへハードコードしない）。
//
// 終了コード: 0 = 必須すべて pass（任意 NG は縮退として続行可）/ 1 = 必須 NG（サイクル開始不可）

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MARKER_RELPATH = path.join('.anytime', 'dev-cycle-preflight.json');
const DAY_MS = 24 * 60 * 60 * 1000;
const MARKER_TTL_MS = 7 * DAY_MS;
const PLAN_RECENT_DAYS = 30;
const REFERENCE_FILES = [
  'agent-rotation.md',
  'delegation.md',
  'codex-cli.md',
  'stopping-rules-playbook.md',
  'model-effort.md',
  'review-log.md',
];
const DELEGATION_SCRIPTS = ['delegation-triage.cjs', 'delegation-contract-check.cjs'];

/** CLAUDE.md 本文から「- docsRoot: <path>」定義を取り出す（無ければ null）。 */
function parseDocsRoot(markdown) {
  const m = /^[-*]\s*docsRoot:\s*(\S+)\s*$/m.exec(markdown ?? '');
  return m ? m[1] : null;
}

/** <workspace>/CLAUDE.md から docsRoot 定義を読む（ファイル・定義が無ければ null）。 */
function readWorkspaceDocsRoot(workspaceRoot) {
  const claudeMdPath = path.join(workspaceRoot, 'CLAUDE.md');
  if (!fs.existsSync(claudeMdPath)) return null;
  return parseDocsRoot(fs.readFileSync(claudeMdPath, 'utf8'));
}

/** SKILL.md 本文から「更新日: YYYY-MM-DD」を取り出す（無ければ null）。 */
function extractSkillUpdated(markdown) {
  const m = /^更新日:\s*(\d{4}-\d{2}-\d{2})/m.exec(markdown ?? '');
  return m ? m[1] : null;
}

/**
 * スキル一式（テストを除く全ファイル）の内容ハッシュ。
 * Why not: 更新日では比べない — 同じ日に 2 回更新すると、新しい版を「実行済み」と誤判定する。
 */
function computeSkillHash(skillDir) {
  const files = fs
    .readdirSync(skillDir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.endsWith('.test.cjs'))
    .map((e) => path.join(e.parentPath ?? e.path, e.name))
    .sort();
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(`${path.relative(skillDir, file)}\0`);
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

/** マーカーと現行スキルの内容ハッシュからプリフライト再実行の要否を判定する。 */
function needsPreflight(marker, currentSkillHash, now = Date.now()) {
  if (marker === null || marker === undefined) return { required: true, reason: 'first-run' };
  if (typeof marker.skillHash !== 'string' || !Array.isArray(marker.degraded)) return { required: true, reason: 'invalid-marker' };
  if (marker.skillHash !== currentSkillHash) return { required: true, reason: 'skill-updated' };
  if (marker.ok !== true) return { required: true, reason: 'last-failed' };
  const checkedAt = Date.parse(marker.checkedAt);
  if (Number.isNaN(checkedAt) || now - checkedAt > MARKER_TTL_MS) {
    return { required: true, reason: 'expired' };
  }
  return { required: false, reason: 'cached' };
}

/** チェック結果を必須 NG（中断）と任意 NG（縮退）に分類する。 */
function classifyOutcome(checks) {
  const requiredFailures = checks
    .filter((c) => c.kind === 'required' && !c.passed)
    .map((c) => c.id);
  const degraded = checks.filter((c) => c.kind === 'optional' && !c.passed).map((c) => c.id);
  return { ok: requiredFailures.length === 0, requiredFailures, degraded };
}

/** 指定した日数以内に更新された項目を返す。 */
function filterRecentEntries(entries, now, days) {
  const cutoff = now - days * DAY_MS;
  return entries.filter(({ mtime }) => mtime >= cutoff);
}

/** 未チェックのタスク行（`- [ ]` / `N. [ ]`）を含むプランを列挙する（フェンス内は無視）。 */
function findIncompletePlans(entries) {
  const result = [];
  for (const { file, content } of entries) {
    let inFence = false;
    let incomplete = false;
    for (const line of String(content).split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (!inFence && /^\s*(?:-|\d+\.)\s+\[ \]\s/.test(line)) {
        incomplete = true;
        break;
      }
    }
    if (incomplete) result.push(file);
  }
  return result;
}

function tryExec(cmd, args, options = {}) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
  } catch (err) {
    // 非ゼロ終了(err.status)とコマンド不在(ENOENT)は「期待される否定結果」なので黙って null。
    // それ以外(EACCES・spawn 失敗等)は異常系として 1 行ログを残す(silent catch 禁止)。
    if (err?.status === null || err?.status === undefined) {
      if (err?.code !== 'ENOENT') {
        console.error(
          `[${new Date().toISOString()}] [WARN] preflight tryExec failed: ${cmd} ${args.join(' ')} — ${err?.message ?? err}`,
        );
      }
    }
    return null;
  }
}

/**
 * クレームの持ち主が生きているか。更新時刻ではなくプロセスの実在で見る
 * （実在・comm が claude・非ゾンビ・starttime 一致の 4 条件）。
 * agent-core の airspace.ts にある isClaimLive の写し。配布先に agent-core が無いため import できない。
 * 条件を変えるときは両方を直す。
 */
function isClaimLive(claim, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  try {
    if (!readFile(`/proc/${claim.pid}/comm`).startsWith('claude')) return false;
    const stat = readFile(`/proc/${claim.pid}/stat`);
    // comm は空白や括弧を含み得るため、最後の `)` より後ろだけを分割する。
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return fields[0] !== 'Z' && fields[19] === claim.starttime;
  } catch {
    // プロセスが無い（ENOENT）のは「終了済み」という正常な結果なのでログを出さない。
    return false;
  }
}

/** 同じ worktree を使う自分以外の生存セッション。台帳が無く検知できない場合は null。 */
function listOtherLiveSessions({ claimsDir, worktree, selfSessionId, isLive = (c) => isClaimLive(c) }) {
  if (claimsDir === null || !fs.existsSync(claimsDir) || !fs.existsSync('/proc')) return null;
  const claims = [];
  for (const name of fs.readdirSync(claimsDir).filter((f) => f.endsWith('.json'))) {
    try {
      const claim = JSON.parse(fs.readFileSync(path.join(claimsDir, name), 'utf8'));
      if (claim === null || typeof claim !== 'object') throw new Error('オブジェクトではありません');
      claims.push(claim);
    } catch (err) {
      console.error(`[${new Date().toISOString()}] [WARN] preflight: クレームを読めません: ${name} — ${err.message}`);
    }
  }
  return claims.filter((c) => c.sessionId !== selfSessionId && c.worktree === worktree && isLive(c));
}

function checkSessions(workspaceRoot) {
  const commonDir = tryExec('git', ['-C', workspaceRoot, 'rev-parse', '--git-common-dir']);
  const sessions = listOtherLiveSessions({
    claimsDir: commonDir === null ? null : path.resolve(workspaceRoot, commonDir, 'anytime', 'claims'),
    worktree: tryExec('git', ['-C', workspaceRoot, 'rev-parse', '--show-toplevel']) ?? workspaceRoot,
    selfSessionId: process.env.CLAUDE_CODE_SESSION_ID,
  });
  let detail;
  if (sessions === null) {
    detail = '台帳（.git/anytime/claims）か /proc が無く検知できない（手動で確認する）';
  } else if (sessions.length === 0) {
    detail = '同じ worktree を使う他の生存セッションなし';
  } else {
    const names = sessions.map((c) => `${c.sessionId}（${c.branch}）`).join(', ');
    detail = `同じ worktree に他の生存セッション ${sessions.length} 件: ${names}。git worktree add で分離する`;
  }
  return { id: 'session-claims', kind: 'optional', passed: sessions !== null, detail, others: sessions?.length ?? null };
}

/** PATH 上の codex CLI を検査する。 */
function checkCodexCli() {
  const codexPath = tryExec(process.platform === 'win32' ? 'where' : 'which', ['codex']);
  return {
    id: 'codex-cli',
    kind: 'optional',
    passed: codexPath !== null,
    detail: codexPath ?? 'PATH に codex なし（Codex 委譲は不可・Claude 実施へ縮退）',
  };
}

/** 副作用のある収集系。checks（必須/任意）と info（事前調査）を返す。 */
function collectChecks({ workspaceRoot, docsRoot, skillDir }) {
  const checks = [];

  const inRepo = tryExec('git', ['-C', workspaceRoot, 'rev-parse', '--is-inside-work-tree']) === 'true';
  const hasDevelop =
    inRepo && tryExec('git', ['-C', workspaceRoot, 'rev-parse', '--verify', '--quiet', 'develop']) !== null;
  checks.push({
    id: 'git-develop',
    kind: 'required',
    passed: hasDevelop,
    detail: inRepo ? (hasDevelop ? 'git リポジトリ・develop ブランチあり' : 'develop ブランチ無し') : 'git リポジトリ外',
  });

  const docsDirs = ['proposal', 'plan', 'spec', 'review'];
  const missingDocs = docsRoot ? docsDirs.filter((d) => !fs.existsSync(path.join(docsRoot, d))) : docsDirs;
  let docsRootDetail;
  if (!docsRoot) {
    docsRootDetail = 'docsRoot 未解決（CLAUDE.md の「- docsRoot: <path>」定義か --docs-root 指定が必要）';
  } else if (missingDocs.length === 0) {
    docsRootDetail = `${docsRoot} 配下 4 dir あり`;
  } else {
    docsRootDetail = `欠落: ${missingDocs.join(', ')}`;
  }
  checks.push({
    id: 'docs-root',
    kind: 'required',
    passed: docsRoot !== null && missingDocs.length === 0,
    detail: docsRootDetail,
  });

  const missingRefs = REFERENCE_FILES.filter(
    (f) => !fs.existsSync(path.join(skillDir, 'references', f)),
  );
  const missingScripts = DELEGATION_SCRIPTS.filter((f) => !fs.existsSync(path.join(skillDir, f)));
  const missing = [...missingRefs.map((f) => `references/${f}`), ...missingScripts];
  checks.push({
    id: 'skill-integrity',
    kind: 'required',
    passed: missing.length === 0,
    detail:
      missing.length === 0
        ? `references ${REFERENCE_FILES.length} 本＋委譲スクリプト ${DELEGATION_SCRIPTS.length} 本あり`
        : `欠落: ${missing.join(', ')}`,
  });

  checks.push(checkCodexCli());

  const agentCore = fs.existsSync(path.join(workspaceRoot, 'packages', 'agent-core', 'package.json'));
  checks.push({
    id: 'agent-core',
    kind: 'optional',
    passed: agentCore,
    detail: agentCore
      ? 'packages/agent-core あり（回転ヘルパ利用可）'
      : 'agent-core なし（回転は手動合算・タスク数上限でフォールバック）',
  });

  checks.push(checkSessions(workspaceRoot));

  const planDir = docsRoot ? path.join(docsRoot, 'plan') : null;
  const PLAN_LIST_CAP = 20;
  let incompletePlans = [];
  let incompletePlanTotal = 0;
  if (planDir !== null && fs.existsSync(planDir)) {
    const entries = fs
      .readdirSync(planDir)
      .filter((f) => f.endsWith('.md') && !f.startsWith('index.'))
      .map((f) => ({
        file: f,
        content: fs.readFileSync(path.join(planDir, f), 'utf8'),
        mtime: fs.statSync(path.join(planDir, f)).mtimeMs,
      }));
    const byRecency = new Map(entries.map((e) => [e.file, e.mtime]));
    const recent = filterRecentEntries(entries, Date.now(), PLAN_RECENT_DAYS);
    const all = findIncompletePlans(recent).sort(
      (a, b) => (byRecency.get(b) ?? 0) - (byRecency.get(a) ?? 0),
    );
    incompletePlanTotal = all.length;
    incompletePlans = all.slice(0, PLAN_LIST_CAP);
  }

  const info = {
    branch: inRepo ? tryExec('git', ['-C', workspaceRoot, 'branch', '--show-current']) : null,
    dirtyFiles: inRepo
      ? (tryExec('git', ['-C', workspaceRoot, 'status', '--porcelain']) || '')
          .split('\n')
          .filter(Boolean).length
      : null,
    incompletePlans,
    incompletePlanTotal,
    incompletePlanWindowDays: PLAN_RECENT_DAYS,
  };

  return { checks, info };
}

function runPreflight({ workspaceRoot, docsRoot }) {
  const skillDir = __dirname;
  const skillMd = fs.existsSync(path.join(skillDir, 'SKILL.md'))
    ? fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8')
    : '';
  const skillUpdated = extractSkillUpdated(skillMd);
  const { checks, info } = collectChecks({ workspaceRoot, docsRoot, skillDir });
  const outcome = classifyOutcome(checks);
  const marker = {
    checkedAt: new Date().toISOString(),
    skillUpdated,
    skillHash: computeSkillHash(skillDir),
    ok: outcome.ok,
    requiredFailures: outcome.requiredFailures,
    degraded: outcome.degraded,
    checks,
    info,
  };
  const markerPath = path.join(workspaceRoot, MARKER_RELPATH);
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  const temporaryPath = `${markerPath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(marker, null, 2)}\n`);
  fs.renameSync(temporaryPath, markerPath);
  return { marker, markerPath };
}

/** 保存済みマーカーを読む。無い・壊れている場合は null（＝初回として実行し直す）。 */
function readMarker(workspaceRoot) {
  const markerPath = path.join(workspaceRoot, MARKER_RELPATH);
  if (!fs.existsSync(markerPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  } catch (err) {
    console.error(`[${new Date().toISOString()}] [WARN] preflight: マーカーを読めません: ${markerPath} — ${err.message}`);
    return null;
  }
}

/** 検査済みの場合は並行セッションと codex CLI の縮退を今回の検査結果で更新する。 */
function summarizeCached(marker, sessions, codex) {
  const current = codex ? [sessions, codex] : [sessions];
  const degraded = marker.degraded.filter((id) => !current.some((check) => check.id === id));
  degraded.push(...current.filter((check) => !check.passed).map((check) => check.id));
  return { cached: true, checkedAt: marker.checkedAt, ok: true, degraded, sessions, ...(codex ? { codex } : {}) };
}

/** 必須チェックと並行セッションを優先して先頭行を組み立てる。 */
function formatHeadline({ ok, cachedAt, degraded = [], others }) {
  if (!ok) return '[dev-cycle preflight] NG（必須チェック失敗）';
  if (others >= 1) {
    return `[dev-cycle preflight] 警告: 同じ worktree に他の生存セッション ${others} 件。git worktree add で分離する`;
  }
  if (cachedAt) {
    return `[dev-cycle preflight] OK（${cachedAt} に検査済み。縮退: ${degraded.join(', ') || 'なし'}）`;
  }
  return '[dev-cycle preflight] OK';
}

function main(argv) {
  const args = argv.slice(2);
  const readOpt = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  const workspaceRoot = path.resolve(readOpt('--workspace', process.cwd()));
  const docsRoot = readOpt('--docs-root', null) ?? readWorkspaceDocsRoot(workspaceRoot);
  const asJson = args.includes('--json');

  if (args.includes('--if-needed')) {
    const cached = readMarker(workspaceRoot);
    if (!needsPreflight(cached, computeSkillHash(__dirname)).required) {
      const sessions = checkSessions(workspaceRoot);
      const codex = checkCodexCli();
      const summary = summarizeCached(cached, sessions, codex);
      if (asJson) {
        console.log(JSON.stringify(summary, null, 2));
      } else {
        console.log(formatHeadline({ ...summary, cachedAt: summary.checkedAt, others: sessions.others }));
        // 警告の先頭行は縮退の一覧を持たないため、別の行で出す（ルート宣言に書く材料）。
        if (sessions.others >= 1) console.log(`  - 縮退: ${summary.degraded.join(', ') || 'なし'}`);
        console.log(`  - ${sessions.id}: ${sessions.detail}`);
        console.log(`  - ${codex.id}: ${codex.detail}`);
      }
      return 0;
    }
  }

  const { marker, markerPath } = runPreflight({ workspaceRoot, docsRoot });
  if (asJson) {
    console.log(JSON.stringify(marker, null, 2));
  } else {
    const sessions = marker.checks.find((check) => check.id === 'session-claims');
    console.log(formatHeadline({ ok: marker.ok, others: sessions.others }));
    for (const c of marker.checks) {
      const mark = c.passed ? 'ok' : c.kind === 'required' ? 'NG(必須)' : '縮退(任意)';
      console.log(`  - ${c.id}: ${mark} — ${c.detail}`);
    }
    const planHead = marker.info.incompletePlans.slice(0, 5);
    console.log(
      `  - 事前調査: branch=${marker.info.branch ?? '-'} / 未コミット ${marker.info.dirtyFiles ?? '-'} 件 / 未完了プラン ${marker.info.incompletePlanTotal} 件（直近 ${marker.info.incompletePlanWindowDays} 日に更新）${
        planHead.length > 0
          ? `（新しい順: ${planHead.join(', ')}${marker.info.incompletePlanTotal > planHead.length ? ' ほか' : ''}）`
          : ''
      }`,
    );
    console.log(`  マーカー: ${markerPath}`);
  }
  return marker.ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main(process.argv));
}

module.exports = {
  parseDocsRoot,
  readWorkspaceDocsRoot,
  extractSkillUpdated,
  computeSkillHash,
  needsPreflight,
  isClaimLive,
  listOtherLiveSessions,
  summarizeCached,
  formatHeadline,
  classifyOutcome,
  filterRecentEntries,
  findIncompletePlans,
  collectChecks,
  runPreflight,
  MARKER_RELPATH,
  MARKER_TTL_MS,
};
