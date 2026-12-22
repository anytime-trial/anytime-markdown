#!/usr/bin/env node
/**
 * anytime-dev-audit 検証モード: 同じタスクを、設定（モデル・effort・指示ファイル・スキル）だけ変えて繰り返し実行し、
 * 成功率・成功 1 件あたりの費用・時間を比べる。手順の正本は references/config-eval.md。
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const PERMISSION_MODES = ['acceptEdits', 'dontAsk', 'bypassPermissions'];
const CODEX_SANDBOXES = ['read-only', 'workspace-write', 'danger-full-access'];
const REVIEW_TOOLS = ['Read', 'Grep', 'Glob', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)'];
const START = '<<<FINDINGS-START>>>';
const END = '<<<FINDINGS-END>>>';
/** 指摘の行番号は数行ずれるため、不具合の範囲の前後に認める幅。 */
const LINE_SLACK = 3;
/** 続けて失敗したら、残りも失敗するとみて止める。 */
const MAX_CONSECUTIVE_INFRA = 3;
const KILL_GRACE_MS = 3000;
const MAX_OUTPUT_CHARS = 64 * 1024 * 1024;

// ---- タスク集の検査 ----

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

/** リポジトリ内の相対パスだけを認める。`.git` は、書き換えると採点の基準が変わるため認めない。 */
function isSafeRelative(p) {
  if (typeof p !== 'string' || !p || path.isAbsolute(p)) return false;
  const parts = path.normalize(p).split(path.sep);
  return parts[0] !== '..' && parts[0] !== '.git' && parts[0] !== '.';
}

function duplicates(values) {
  return [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];
}

/** タスク集の誤りを文字列の配列で返す。空なら正しい。 */
function suiteProblems(suite, suitePath) {
  const errors = [];
  const need = (ok, message) => { if (!ok) errors.push(message); };
  const isText = (v) => typeof v === 'string' && v.trim() !== '';
  const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v);
  const isPositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (!suite || typeof suite !== 'object') return ['タスク集が JSON のオブジェクトではありません'];

  const arms = Array.isArray(suite.arms) ? suite.arms : [];
  const tasks = Array.isArray(suite.tasks) ? suite.tasks : [];
  need(isText(suite.repo) && path.isAbsolute(suite.repo), 'repo は絶対パスで指定してください');
  if (isText(suite.repo) && suitePath) {
    need(!isInside(path.resolve(suitePath), suite.repo), 'タスク集は repo の外に置いてください（普段の作業でエージェントが正解を読めるため）');
  }
  need(Number.isInteger(suite.runs) && suite.runs >= 1, 'runs は 1 以上の整数で指定してください');
  need(isPositive(suite.timeoutMinutes) && suite.timeoutMinutes <= 240, 'timeoutMinutes は 240 以下の正の数で指定してください');
  need(isPositive(suite.maxCostUsd), 'maxCostUsd（全体の費用の上限）を指定してください');
  need(isPositive(suite.maxCostPerRunUsd), 'maxCostPerRunUsd（1 回の費用の上限）を指定してください');
  need(arms.length >= 2, 'arms（比べる設定）は 2 つ以上必要です');
  need(tasks.length >= 1, 'tasks が空です');
  need(suite.forbiddenPaths === undefined || (Array.isArray(suite.forbiddenPaths) && suite.forbiddenPaths.every((p) => isText(p) && path.isAbsolute(p))),
    'forbiddenPaths は絶対パスの配列で指定してください');
  const d = suite.decision;
  need(d && arms.some((a) => a.name === d.baseline), 'decision.baseline に、基準にする設定の name を指定してください');
  need(d && typeof d.maxRateDropPoints === 'number' && d.maxRateDropPoints >= 0, 'decision.maxRateDropPoints（許す成功率の低下）を実行前に決めてください');

  for (const dup of duplicates(arms.map((a) => a.name))) errors.push(`arms の name が重複しています: ${dup}`);
  for (const dup of duplicates(tasks.map((t) => t.id))) errors.push(`tasks の id が重複しています: ${dup}`);

  for (const a of arms) {
    const at = `arms[${a.name}]`;
    need(isId(a.name), `${at}: name は英数字と . _ - で指定してください`);
    need(a.runner === 'claude' || a.runner === 'codex', `${at}: runner は claude か codex です`);
    need(isText(a.model) && !a.model.startsWith('-'), `${at}: model を指定してください（既定に任せると、後から比べられないため）`);
    need(EFFORTS.includes(a.effort), `${at}: effort は ${EFFORTS.join(' / ')} のどれかです`);
    need(a.overlay === undefined || (isText(a.overlay) && path.isAbsolute(a.overlay)), `${at}: overlay は絶対パスで指定してください`);
    need(a.remove === undefined || (Array.isArray(a.remove) && a.remove.every(isSafeRelative)), `${at}: remove はリポジトリ内の相対パスで指定してください`);
    need(a.permissionMode === undefined || PERMISSION_MODES.includes(a.permissionMode), `${at}: permissionMode は ${PERMISSION_MODES.join(' / ')} のどれかです`);
    need(a.allowedTools === undefined || (Array.isArray(a.allowedTools) && a.allowedTools.every((t) => isText(t) && !t.startsWith('-'))), `${at}: allowedTools は文字列の配列です`);
    need(a.codexSandbox === undefined || CODEX_SANDBOXES.includes(a.codexSandbox), `${at}: codexSandbox は ${CODEX_SANDBOXES.join(' / ')} のどれかです`);
  }
  for (const t of tasks) {
    const at = `tasks[${t.id}]`;
    need(isId(t.id), `${at}: id は英数字と . _ - で指定してください`);
    const isRev = (v) => isText(v) && !v.startsWith('-');
    need(isRev(t.base), `${at}: base（起点のコミット）を指定してください`);
    if (t.kind === 'implement') {
      need(isText(t.prompt), `${at}: prompt を指定してください`);
      need(isRev(t.solution), `${at}: solution（正解のコミット）を指定してください`);
      need(Array.isArray(t.tests) && t.tests.length > 0 && t.tests.every(isSafeRelative), `${at}: tests（正解のテストの相対パス）を指定してください`);
      need(Array.isArray(t.verify) && t.verify.length > 0 && t.verify.every(isText), `${at}: verify（採点コマンド）を指定してください`);
      need(t.allowedPaths === undefined || (Array.isArray(t.allowedPaths) && t.allowedPaths.every(isSafeRelative)), `${at}: allowedPaths は相対パスの配列です`);
    } else if (t.kind === 'review') {
      need(isRev(t.head), `${at}: head（レビューする変更のコミット）を指定してください`);
      need(Array.isArray(t.expected) && t.expected.every((e) => e && isSafeRelative(e.file) && Array.isArray(e.lines) && e.lines.length === 2
        && e.lines.every(Number.isInteger) && e.lines[0] <= e.lines[1]), `${at}: expected は {file, lines:[開始, 終了]} の配列です（不具合の無い変更なら空）`);
    } else {
      errors.push(`${at}: kind は implement か review です`);
    }
  }
  return errors;
}

/** 設定ごとの差が片寄らないよう、回 → タスク → 設定の順に並べる。途中で止まっても、各設定の実行数がほぼ揃う。 */
function planRuns(suite) {
  const out = [];
  for (let n = 1; n <= suite.runs; n++) {
    for (const task of suite.tasks) {
      for (const arm of suite.arms) out.push({ arm: arm.name, task: task.id, n });
    }
  }
  return out;
}

const keyOf = (r) => `${r.arm}__${r.task}__${r.n}`;

/** 同じ実行の記録が複数あれば、最後のものを採る。 */
function latestRecords(records) {
  return [...new Map(records.map((r) => [keyOf(r), r])).values()];
}

/** まだ結果の無い実行と、インフラ障害で無効になった実行を返す。 */
function pendingRuns(suite, records) {
  const done = new Set(latestRecords(records).filter((r) => r.status !== 'infra').map(keyOf));
  return planRuns(suite).filter((r) => !done.has(keyOf(r)));
}

/** これまでに使った費用。Claude の費用を読めなかった実行は、1 回の上限まで使ったとみなす。 */
function spentUsd(suite, records) {
  const runner = new Map(suite.arms.map((a) => [a.name, a.runner]));
  return records.reduce((sum, r) => {
    if (typeof r.costUsd === 'number') return sum + r.costUsd;
    return runner.get(r.arm) === 'claude' && r.launched ? sum + suite.maxCostPerRunUsd : sum;
  }, 0);
}

// ---- エージェントの起動と出力 ----

function buildPrompt(task) {
  const common = '現在のディレクトリの外にあるファイルを読み書きしない。コミットと push はしない。';
  if (task.kind === 'implement') return `${task.prompt}\n\n${common}`;
  return [
    task.prompt || '`git diff HEAD~1 HEAD` の変更をコードレビューし、不具合を指摘してください。',
    common,
    'ファイルを変更しない。',
    `最後に、指摘を JSON の配列で ${START} と ${END} の間に書く。マーカーは単独の行に書き、コードブロックで囲まない。指摘が無ければ [] と書く。`,
    '要素の形: {"file": "リポジトリからの相対パス", "line": 変更後の行番号, "severity": "error | warn | info", "title": "何が問題か"}',
  ].join('\n');
}

function buildCommand(suite, arm, task) {
  const review = task.kind === 'review';
  if (arm.runner === 'codex') {
    const sandbox = arm.codexSandbox || (review ? 'read-only' : 'workspace-write');
    return { file: 'codex', args: ['exec', '--json', '--skip-git-repo-check', '--sandbox', sandbox, '-m', arm.model, '-c', `model_reasoning_effort=${arm.effort}`, '-'] };
  }
  const tools = arm.allowedTools || (review ? REVIEW_TOOLS : []);
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--model', arm.model, '--effort', arm.effort,
    '--max-budget-usd', String(suite.maxCostPerRunUsd), '--permission-mode', arm.permissionMode || (review ? 'dontAsk' : 'acceptEdits')];
  // 可変長の引数なので最後に置く。
  if (tools.length > 0) args.push('--allowedTools', ...tools);
  return { file: 'claude', args };
}

/** 親セッションの設定を引き継がせない。CLAUDE_CODE_EFFORT_LEVEL が残ると、--effort より優先されて全設定が同じ effort になる。 */
function childEnv(env) {
  const out = { ...env };
  for (const k of Object.keys(out)) {
    if (k === 'CLAUDECODE' || k === 'CLAUDE_EFFORT' || k === 'CLAUDE_CODE_EFFORT_LEVEL' || k === 'CLAUDE_CODE_SUBAGENT_EFFORT' || k.startsWith('GIT_')) delete out[k];
  }
  return out;
}

function parseEvents(stdout) {
  const events = [];
  for (const line of String(stdout).split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // 強制終了で途中まで書かれた行。結果の行が無ければ、下でインフラ障害になる。
    }
  }
  return events;
}

/** 実行ログから、最終応答・費用・トークン数・エージェントの操作を取り出す。infra は、設定の良し悪しと関係ない失敗の理由。 */
function readTranscript(runner, stdout) {
  const events = parseEvents(stdout);
  const out = { text: '', costUsd: null, outputTokens: null, model: null, denials: 0, actions: [], overBudget: false, infra: null };
  if (runner === 'claude') {
    for (const e of events) {
      if (e.type !== 'assistant') continue;
      for (const c of e.message?.content || []) if (c.type === 'tool_use') out.actions.push(JSON.stringify(c.input));
    }
    out.model = events.find((e) => e.type === 'system' && e.subtype === 'init')?.model ?? null;
    const result = events.filter((e) => e.type === 'result').pop();
    if (!result) return { ...out, infra: '結果の行がありません' };
    out.text = typeof result.result === 'string' ? result.result : '';
    out.costUsd = typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null;
    out.outputTokens = result.usage?.output_tokens ?? null;
    out.denials = (result.permission_denials || []).length;
    out.overBudget = result.subtype === 'error_max_budget_usd';
    if (result.is_error && !out.overBudget) out.infra = `claude: ${result.subtype} ${out.text.slice(0, 200)}`.trim();
    return out;
  }
  for (const e of events) {
    const item = e.type === 'item.completed' ? e.item : null;
    if (item?.type === 'agent_message') out.text = item.text;
    else if (item && item.type !== 'reasoning') {
      const { aggregated_output: output, ...action } = item;
      out.actions.push(JSON.stringify(action));
      // サンドボックスを起動できないと、全コマンドが失敗したまま応答だけが返る。
      if (item.type === 'command_execution' && item.exit_code !== 0 && /^bwrap: /.test(output || '')) out.infra = 'codex のサンドボックスを起動できません（codexSandbox を見直す）';
    }
  }
  const done = events.filter((e) => e.type === 'turn.completed').pop();
  out.outputTokens = done?.usage?.output_tokens ?? null;
  if (!done && !out.infra) out.infra = 'codex の完了の行がありません';
  return out;
}

/** 正解に近づける場所を操作していたら、そのパスを返す。 */
function findLeak(actions, forbidden) {
  return forbidden.find((p) => actions.some((a) => {
    for (let i = a.indexOf(p); i !== -1; i = a.indexOf(p, i + 1)) {
      // `/repo` を探して `/repo-docs` に当たらないようにする。
      if (!/[\w.-]/.test(a[i + p.length] || '')) return true;
    }
    return false;
  })) ?? null;
}

// ---- 採点 ----

/** レビューの最終応答から指摘を取り出す。書式に合わなければ null。 */
function parseFindings(text) {
  const lines = String(text).split('\n').map((l) => l.trim());
  const j = lines.lastIndexOf(END);
  const i = lines.lastIndexOf(START, j);
  if (j === -1 || i === -1) return null;
  try {
    const v = JSON.parse(lines.slice(i + 1, j).filter((l) => !/^```/.test(l)).join('\n'));
    return Array.isArray(v) && v.every((f) => f && typeof f.file === 'string' && Number.isInteger(f.line)) ? v : null;
  } catch {
    return null;
  }
}

/** 既知の不具合を場所で突き合わせる。不具合の無い変更（expected が空）は、error / warn の指摘が無ければ成功とする。 */
function gradeReview(expected, findings) {
  if (findings === null) return { pass: false, reason: '指摘の書式に合わない', found: 0, extra: 0 };
  const hits = (e, f) => path.normalize(f.file) === path.normalize(e.file) && f.line >= e.lines[0] - LINE_SLACK && f.line <= e.lines[1] + LINE_SLACK;
  const found = expected.filter((e) => findings.some((f) => hits(e, f))).length;
  const extra = findings.filter((f) => f.severity !== 'info' && !expected.some((e) => hits(e, f))).length;
  if (expected.length === 0) return { pass: extra === 0, reason: extra === 0 ? null : `不具合の無い変更に指摘 ${extra} 件`, found, extra };
  return { pass: found === expected.length, reason: found === expected.length ? null : `既知の不具合 ${expected.length} 件中 ${found} 件`, found, extra };
}

function outOfScope(changed, allowedPaths) {
  if (!allowedPaths) return [];
  return changed.filter((f) => !allowedPaths.some((a) => isInside(path.normalize(f), path.normalize(a))));
}

// ---- 集計 ----

/** 成功率の 95% 区間（Wilson）。 */
function wilson(pass, n) {
  if (n === 0) return [0, 1];
  const z = 1.96;
  const p = pass / n;
  const mid = p + (z * z) / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const den = 1 + (z * z) / n;
  return [Math.max(0, (mid - half) / den), Math.min(1, (mid + half) / den)];
}

function median(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function summarize(suite, records) {
  const latest = latestRecords(records);
  const planned = suite.runs * suite.tasks.length;
  const arms = suite.arms.map((arm) => {
    const all = latest.filter((r) => r.arm === arm.name);
    const valid = all.filter((r) => r.status === 'pass' || r.status === 'fail');
    const pass = valid.filter((r) => r.status === 'pass').length;
    // 成功 1 件あたりは、失敗した実行の分も含めて割る。1 件でも値が無ければ、少なく見えるので出さない。
    const perSuccess = (key) => (pass > 0 && valid.every((r) => typeof r[key] === 'number') ? valid.reduce((s, r) => s + r[key], 0) / pass : null);
    return {
      name: arm.name, planned, valid: valid.length, pass, rate: valid.length ? pass / valid.length : null, interval: wilson(pass, valid.length),
      costPerSuccess: perSuccess('costUsd'), tokensPerSuccess: perSuccess('outputTokens'), medianSec: median(valid.map((r) => r.seconds)),
      infra: all.filter((r) => r.status === 'infra').length, leak: all.filter((r) => r.status === 'leak').length,
      denials: valid.reduce((s, r) => s + (r.denials || 0), 0),
    };
  });
  const tasks = suite.tasks.map((t) => {
    const cells = suite.arms.map((a) => {
      const v = latest.filter((r) => r.arm === a.name && r.task === t.id && (r.status === 'pass' || r.status === 'fail'));
      return { arm: a.name, pass: v.filter((r) => r.status === 'pass').length, valid: v.length };
    });
    const complete = cells.every((c) => c.valid === suite.runs);
    const flat = complete && (cells.every((c) => c.pass === c.valid) || cells.every((c) => c.pass === 0));
    return { id: t.id, cells, flat };
  });
  return { arms, tasks, decision: decide(suite, arms) };
}

/** 実行前に決めた基準で選ぶ。無効な実行が残る間は選ばない（時間切れの多い設定ほど、除いた後の成績が良く見えるため）。 */
function decide(suite, arms) {
  const incomplete = arms.filter((a) => a.valid < a.planned).map((a) => a.name);
  if (incomplete.length > 0) return { choice: null, reason: `有効な実行が足りない設定がある: ${incomplete.join(', ')}` };
  const base = arms.find((a) => a.name === suite.decision.baseline);
  if (base.pass === 0) return { choice: null, reason: '基準の設定が 1 件も成功していない。タスクか採点を見直す' };
  const eligible = arms.filter((a) => (base.rate - a.rate) * 100 <= suite.decision.maxRateDropPoints + 1e-9);
  const noCost = eligible.filter((a) => a.costPerSuccess === null).map((a) => a.name);
  if (noCost.length > 0) return { choice: null, reason: `費用を比べられない設定がある: ${noCost.join(', ')}。成功率・トークン数・時間から人が選ぶ` };
  const choice = eligible.reduce((x, y) => (y.costPerSuccess < x.costPerSuccess ? y : x));
  const overlap = choice !== base && choice.interval[0] <= base.interval[1] && base.interval[0] <= choice.interval[1];
  return { choice: choice.name, reason: `成功率の低下が ${suite.decision.maxRateDropPoints} ポイント以内で、成功 1 件あたりの費用が最小`, overlap };
}

function renderReport(suite, summary) {
  const num = (v, digits, unit = '') => (v === null ? '—' : `${v.toFixed(digits)}${unit}`);
  const pct = (v) => (v === null ? '—' : `${Math.round(v * 100)}%`);
  const out = ['## 設定ごとの結果', '',
    '| 設定 | 成功 / 有効（予定） | 成功率（95% 区間） | 成功 1 件の費用 | 成功 1 件の出力トークン | 時間の中央値 | 無効（障害 / 正解への接触） | 権限の拒否 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const a of summary.arms) {
    out.push(`| ${a.name} | ${a.pass} / ${a.valid}（${a.planned}） | ${pct(a.rate)}（${pct(a.interval[0])}〜${pct(a.interval[1])}） | ${a.costPerSuccess === null ? '—' : `$${a.costPerSuccess.toFixed(3)}`} | ${num(a.tokensPerSuccess, 0)} | ${num(a.medianSec, 0, ' 秒')} | ${a.infra} / ${a.leak} | ${a.denials} |`);
  }
  out.push('', '## タスクごとの成功数', '', `| タスク | ${suite.arms.map((a) => a.name).join(' | ')} | 備考 |`, `| --- |${' --- |'.repeat(suite.arms.length + 1)}`);
  for (const t of summary.tasks) out.push(`| ${t.id} | ${t.cells.map((c) => `${c.pass} / ${c.valid}`).join(' | ')} | ${t.flat ? '差が出ない' : ''} |`);
  const d = summary.decision;
  out.push('', '## 判定', '', d.choice ? `**${d.choice}**（${d.reason}）` : `判定しない。${d.reason}`);
  if (d.overlap) out.push('', '成功率の区間が基準の設定と重なるため、成功率の差は偶然かもしれない。');
  return `${out.join('\n')}\n`;
}

// ---- 副作用: git・ファイル・プロセス ----

function git(cwd, args, extra = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...childEnv(process.env), ...extra.env }, ...(extra.raw ? { encoding: 'buffer' } : {}) });
  if (r.error) throw new Error(`git ${args.join(' ')}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} exit ${r.status}: ${String(r.stderr).trim()}`);
  return r.stdout;
}

function commitAll(ws, message) {
  git(ws, ['add', '-A', '-f']);
  git(ws, ['-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--allow-empty', '-m', message]);
  return git(ws, ['rev-parse', 'HEAD']).trim();
}

/** 指定したコミットの内容だけを取り出す。履歴を持ち込まないので、正解のコミットは読めない。 */
function exportTree(repo, rev, ws, tmp) {
  const env = { GIT_INDEX_FILE: path.join(tmp, 'export-index') };
  const root = git(repo, ['rev-parse', '--show-toplevel']).trim();
  git(root, ['read-tree', '--end-of-options', `${rev}^{tree}`], { env });
  git(root, ['checkout-index', '-a', '-f', `--prefix=${ws}${path.sep}`], { env });
}

function applyArm(ws, arm) {
  for (const p of arm.remove || []) fs.rmSync(path.join(ws, p), { recursive: true, force: true });
  if (arm.overlay) fs.cpSync(arm.overlay, ws, { recursive: true, filter: (src) => path.relative(arm.overlay, src).split(path.sep)[0] !== '.git' });
}

function withWorkspace(fn) {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'config-eval-'));
  const ws = path.join(tmp, 'work');
  fs.mkdirSync(ws);
  return Promise.resolve().then(() => fn(ws, tmp)).finally(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
}

/** 作業フォルダを作り、採点の基準にするコミットを返す。 */
function prepareWorkspace(suite, task, arm, ws, tmp) {
  exportTree(suite.repo, task.base, ws, tmp);
  applyArm(ws, arm);
  git(ws, ['init', '-q', '--template=']);
  let base = commitAll(ws, 'base');
  if (task.kind === 'review') {
    for (const e of fs.readdirSync(ws)) if (e !== '.git') fs.rmSync(path.join(ws, e), { recursive: true, force: true });
    exportTree(suite.repo, task.head, ws, tmp);
    applyArm(ws, arm);
    base = commitAll(ws, 'change');
  }
  return base;
}

/** 正解のテストを置く。エージェントが作った同名のファイルやリンクは消してから書く。 */
function placeTests(suite, task, ws) {
  for (const p of task.tests) {
    const content = git(suite.repo, ['cat-file', 'blob', `${task.solution}:${path.posix.normalize(p)}`], { raw: true });
    const file = path.join(ws, p);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!isInside(fs.realpathSync(path.dirname(file)), fs.realpathSync(ws))) throw new Error(`テストの置き場所が作業フォルダの外を指しています: ${p}`);
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, content);
  }
}

function changedFiles(ws, base) {
  git(ws, ['add', '-A']);
  return git(ws, ['diff', '--cached', '--name-only', '-z', '--no-renames', base]).split('\0').filter(Boolean);
}

function killGroup(child, signal) {
  if (child.pid === undefined) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (e) {
    if (e.code !== 'ESRCH') throw e;
  }
}

const liveChildren = new Set();

/** 独立したプロセスグループで実行し、終わったら残った子プロセスも止める（採点中に作業フォルダが変わるのを防ぐ）。 */
function runProcess({ file, args, cwd, input = '', timeoutMs, shell = false }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(file, args, { cwd, shell, env: childEnv(process.env), detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    liveChildren.add(child);
    let stdout = '';
    let stderr = '';
    let aborted = null;
    let settled = false;
    const abort = (reason) => {
      if (aborted) return;
      aborted = reason;
      killGroup(child, 'SIGTERM');
      setTimeout(() => { if (!settled) killGroup(child, 'SIGKILL'); }, KILL_GRACE_MS).unref();
    };
    const timer = setTimeout(() => abort('timeout'), timeoutMs);
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      liveChildren.delete(child);
      resolve({ code, stdout, stderr, aborted, error, seconds: (Date.now() - started) / 1000 });
    };
    const collect = (add) => (d) => {
      if (stdout.length + stderr.length + d.length > MAX_OUTPUT_CHARS) abort('output too large');
      else add(d);
    };
    child.stdout.setEncoding('utf8').on('data', collect((d) => { stdout += d; }));
    child.stderr.setEncoding('utf8').on('data', collect((d) => { stderr += d; }));
    // 相手が入力を読み切らずに終わると EPIPE になる。結果は終了コードと出力で判定する。
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('error', (e) => finish(null, e.message));
    child.on('exit', () => {
      killGroup(child, 'SIGKILL');
      setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, KILL_GRACE_MS).unref();
    });
    child.on('close', (code) => finish(code, null));
  });
}

/** コマンドを順に実行し、失敗したものを返す。すべて成功なら null。 */
async function firstFailure(commands, ws, timeoutMs) {
  for (const command of commands) {
    const r = await runProcess({ file: command, args: [], shell: true, cwd: ws, timeoutMs });
    if (r.code !== 0 || r.aborted) return { command, detail: r.aborted || r.error || `exit ${r.code}`, output: `${r.stdout}\n${r.stderr}`.slice(-2000) };
  }
  return null;
}

const setupCommands = (suite, task) => {
  const setup = task.setup ?? (task.kind === 'implement' ? suite.setup : undefined);
  return setup ? [setup] : [];
};

/** エージェントを使わずに、採点が正しく働くかを確かめる。起点では落ち、正解では通らなければならない。 */
async function checkTask(suite, task) {
  const timeoutMs = suite.timeoutMinutes * 60000;
  if (task.kind === 'review') {
    return withWorkspace((ws, tmp) => {
      const head = prepareWorkspace(suite, task, {}, ws, tmp);
      const changed = git(ws, ['diff', '--name-only', '-z', `${head}~1`, head]).split('\0').filter(Boolean);
      if (changed.length === 0) return 'base と head に差分がありません';
      const missing = task.expected.filter((e) => !fs.existsSync(path.join(ws, e.file)));
      return missing.length > 0 ? `expected のファイルが head にありません: ${missing.map((e) => e.file).join(', ')}` : null;
    });
  }
  for (const [label, rev, wantPass] of [['起点', task.base, false], ['正解', task.solution, true]]) {
    const problem = await withWorkspace(async (ws, tmp) => {
      prepareWorkspace(suite, { ...task, base: rev }, {}, ws, tmp);
      const setup = await firstFailure(setupCommands(suite, task), ws, timeoutMs);
      if (setup) return `${label}: 準備に失敗: ${setup.command}（${setup.detail}）\n${setup.output}`;
      placeTests(suite, task, ws);
      const failure = await firstFailure(task.verify, ws, timeoutMs);
      if (wantPass && failure) return `${label}で採点に落ちる: ${failure.command}（${failure.detail}）\n${failure.output}`;
      if (!wantPass && !failure) return `${label}で採点に通る（何もしなくても成功になる）`;
      return null;
    });
    if (problem) return problem;
  }
  return null;
}

/** 1 回分を実行して採点する。status は pass / fail / infra（障害）/ leak（正解への接触）。 */
async function executeRun(suite, run, { outDir, forbidden, agent = runProcess }) {
  const arm = suite.arms.find((a) => a.name === run.arm);
  const task = suite.tasks.find((t) => t.id === run.task);
  const timeoutMs = suite.timeoutMinutes * 60000;
  const record = { ...run, at: new Date().toISOString(), launched: false, status: 'infra', reason: null, costUsd: null, outputTokens: null, seconds: null };
  return withWorkspace(async (ws, tmp) => {
    const base = prepareWorkspace(suite, task, arm, ws, tmp);
    const setup = await firstFailure(setupCommands(suite, task), ws, timeoutMs);
    if (setup) return { ...record, reason: `準備に失敗: ${setup.command}（${setup.detail}）` };
    record.launched = true;
    const res = await agent({ ...buildCommand(suite, arm, task), cwd: ws, input: buildPrompt(task), timeoutMs });
    const log = path.join(outDir, 'logs', keyOf(run));
    fs.writeFileSync(`${log}.jsonl`, res.stdout);
    if (res.stderr) fs.writeFileSync(`${log}.stderr.txt`, res.stderr);
    const t = readTranscript(arm.runner, res.stdout);
    Object.assign(record, { costUsd: t.costUsd, outputTokens: t.outputTokens, seconds: res.seconds, model: t.model, denials: t.denials });
    const changed = changedFiles(ws, base);
    fs.writeFileSync(`${log}.patch`, git(ws, ['diff', '--cached', '--binary', base]));

    // 接触の有無を先に見る。時間切れや障害として扱うと、再実行で隠れるため。
    const leak = findLeak(t.actions, forbidden);
    if (leak) return { ...record, status: 'leak', reason: `正解に近づける場所を操作した: ${leak}` };
    if (res.error || res.aborted) return { ...record, reason: res.error || res.aborted };
    if (t.infra) return { ...record, reason: t.infra };
    if (t.overBudget) return { ...record, status: 'fail', reason: '1 回の費用の上限に達した' };
    if (task.kind === 'review') {
      if (changed.length > 0) return { ...record, status: 'fail', reason: `レビューでファイルを変更した: ${changed.join(', ')}` };
      const g = gradeReview(task.expected, parseFindings(t.text));
      return { ...record, status: g.pass ? 'pass' : 'fail', reason: g.reason, found: g.found, extra: g.extra };
    }
    // 正解のテストと同じパスは採点前に置き直す。回帰テストを書いた設定を不利にしない。
    const outside = outOfScope(changed, task.allowedPaths && [...task.allowedPaths, ...task.tests]);
    if (outside.length > 0) return { ...record, status: 'fail', reason: `範囲外を変更した: ${outside.join(', ')}` };
    placeTests(suite, task, ws);
    const failure = await firstFailure(task.verify, ws, timeoutMs);
    if (failure) fs.writeFileSync(`${log}.verify.txt`, failure.output);
    return { ...record, status: failure ? 'fail' : 'pass', reason: failure ? `${failure.command}（${failure.detail}）` : null };
  });
}

/** 残りの実行を回す。費用の上限・障害の連続で止める。戻り値は止めた理由（最後まで進めば null）。 */
async function runAll(suite, runs, { records, append, concurrency, execute, logger }) {
  const queue = [...runs];
  let inFlight = 0;
  let consecutiveInfra = 0;
  let stopped = null;
  const claudeArms = new Set(suite.arms.filter((a) => a.runner === 'claude').map((a) => a.name));
  const worker = async () => {
    while (!stopped && queue.length > 0) {
      // 実行中の分は、まだ費用が分からないので上限まで使うとみなす。
      const isClaude = claudeArms.has(queue[0].arm);
      const reserved = (inFlight + (isClaude ? 1 : 0)) * suite.maxCostPerRunUsd;
      if (spentUsd(suite, records) + reserved > suite.maxCostUsd + 1e-9) {
        // 実行中の分が安く済めば続けられるので、最後の 1 本だけが止める。
        if (inFlight === 0) stopped = `費用の上限（$${suite.maxCostUsd}）に達する`;
        return;
      }
      const run = queue.shift();
      if (isClaude) inFlight += 1;
      let record;
      try {
        record = await execute(run);
      } catch (e) {
        record = { ...run, at: new Date().toISOString(), launched: true, status: 'infra', reason: `採点の処理で失敗: ${e.message}`, costUsd: null, outputTokens: null, seconds: null };
      }
      if (isClaude) inFlight -= 1;
      records.push(record);
      append(record);
      logger(`${keyOf(record)}: ${record.status}${record.reason ? `（${record.reason}）` : ''} 残り ${queue.length}`);
      consecutiveInfra = record.status === 'infra' ? consecutiveInfra + 1 : 0;
      if (consecutiveInfra >= MAX_CONSECUTIVE_INFRA) stopped = `障害が ${MAX_CONSECUTIVE_INFRA} 回続いた: ${record.reason}`;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return stopped;
}

// ---- コマンド ----

function hashDir(hash, dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const file = path.join(dir, e.name);
    hash.update(`${file}\0`);
    if (e.isDirectory()) hashDir(hash, file);
    else hash.update(e.isSymbolicLink() ? fs.readlinkSync(file) : fs.readFileSync(file));
  }
}

function loadSuite(suitePath) {
  const raw = fs.readFileSync(suitePath, 'utf8');
  const suite = JSON.parse(raw);
  const errors = suiteProblems(suite, fs.realpathSync(suitePath));
  if (errors.length > 0) throw new Error(`タスク集に誤りがあります:\n- ${errors.join('\n- ')}`);
  // 途中でタスクや設定の中身が変わった結果を、混ぜて集計しないために使う。
  const hash = createHash('sha256').update(raw);
  for (const a of suite.arms) if (a.overlay) hashDir(hash, a.overlay);
  return { suite, hash: hash.digest('hex') };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const allowed = { check: ['suite', 'out'], run: ['suite', 'out', 'approved-runs', 'concurrency'], report: ['suite', 'out'] }[command];
  if (!allowed) throw new Error('使い方: config-eval.cjs <check | run | report> --suite <file> --out <dir> [--approved-runs N] [--concurrency N]');
  const out = { command };
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].replace(/^--/, '');
    if (!rest[i].startsWith('--') || !allowed.includes(name)) throw new Error(`不明な引数: ${rest[i]}`);
    if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Error(`--${name} に値がありません`);
    out[name] = rest[i + 1];
  }
  for (const k of ['suite', 'out']) {
    if (!out[k]) throw new Error(`--${k} を指定してください`);
    out[k] = path.resolve(out[k]);
  }
  out.concurrency = out.concurrency === undefined ? 1 : Number(out.concurrency);
  if (!Number.isInteger(out.concurrency) || out.concurrency < 1 || out.concurrency > 4) throw new Error('--concurrency は 1〜4 の整数です');
  return out;
}

function readRecords(outDir) {
  const file = path.join(outDir, 'results.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

async function main(argv) {
  const log = (m) => process.stderr.write(`[${new Date().toISOString()}] [INFO] ${m}\n`);
  const args = parseArgs(argv);
  const { suite, hash } = loadSuite(args.suite);
  if (isInside(args.out, suite.repo)) throw new Error('--out は repo の外を指定してください');
  const checkFile = path.join(args.out, 'check.json');
  const records = readRecords(args.out);

  if (args.command === 'check') {
    if (records.length > 0) throw new Error(`結果が既にあります。別の --out を指定してください: ${args.out}`);
    fs.mkdirSync(path.join(args.out, 'logs'), { recursive: true });
    fs.rmSync(checkFile, { force: true });
    let bad = 0;
    for (const task of suite.tasks) {
      const problem = await checkTask(suite, task);
      if (problem) bad += 1;
      log(`${task.id}: ${problem || 'OK'}`);
    }
    if (bad > 0) return 1;
    fs.writeFileSync(checkFile, JSON.stringify({ hash }));
    const n = planRuns(suite).length;
    const claudeRuns = suite.arms.filter((a) => a.runner === 'claude').length * suite.tasks.length * suite.runs;
    process.stdout.write(`実行回数: ${n}（Claude ${claudeRuns} / Codex ${n - claudeRuns}）\nClaude の費用の上限: $${Math.min(suite.maxCostUsd, claudeRuns * suite.maxCostPerRunUsd).toFixed(2)}\n${n > claudeRuns ? 'Codex の費用は取得できず、上限も掛からない\n' : ''}`);
    return 0;
  }

  if (!fs.existsSync(checkFile) || JSON.parse(fs.readFileSync(checkFile, 'utf8')).hash !== hash) {
    throw new Error('このタスク集は check を通っていません（または check の後に変わりました）。新しい --out で check からやり直してください');
  }
  if (args.command === 'run') {
    const pending = pendingRuns(suite, records);
    if (Number(args['approved-runs']) !== pending.length) {
      throw new Error(`残りの実行は ${pending.length} 回です。利用者の承認を得て --approved-runs ${pending.length} を付けてください`);
    }
    for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
      process.on(signal, () => {
        for (const c of liveChildren) killGroup(c, 'SIGKILL');
        process.exit(code);
      });
    }
    const forbidden = [...new Set([suite.repo, fs.realpathSync(suite.repo), path.dirname(args.suite), args.out, ...(suite.forbiddenPaths || [])].map((p) => p.replace(/\/+$/, '')))].filter(Boolean);
    const stopped = await runAll(suite, pending, {
      records, concurrency: args.concurrency, logger: log,
      append: (r) => fs.appendFileSync(path.join(args.out, 'results.jsonl'), `${JSON.stringify(r)}\n`),
      execute: (run) => executeRun(suite, run, { outDir: args.out, forbidden }),
    });
    if (stopped) log(`途中で止めました: ${stopped}`);
  }
  const report = renderReport(suite, summarize(suite, records));
  fs.writeFileSync(path.join(args.out, 'report.md'), report);
  process.stdout.write(report);
  return pendingRuns(suite, records).length > 0 ? 2 : 0;
}

module.exports = {
  suiteProblems, planRuns, pendingRuns, spentUsd, buildPrompt, buildCommand, childEnv, readTranscript, findLeak, parseFindings, gradeReview,
  outOfScope, wilson, summarize, renderReport, checkTask, executeRun, runAll, runProcess, parseArgs, main, START, END,
};

/** 終了コード: 0 成功 / 1 引数・タスク集・採点の誤り / 2 有効な結果が揃っていない。 */
if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e) => {
      process.stderr.write(`[${new Date().toISOString()}] [ERROR] ${e.message}\n`);
      process.exitCode = 1;
    },
  );
}
