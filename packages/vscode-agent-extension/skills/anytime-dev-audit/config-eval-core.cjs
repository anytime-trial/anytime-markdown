/**
 * anytime-dev-audit 検証モードの、副作用の無い処理（タスク集の検査・起動引数・ログの読み取り・採点・集計）。
 * git・ファイル・プロセスを扱う処理は config-eval.cjs に置く。
 */
'use strict';

const path = require('node:path');

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const PERMISSION_MODES = ['acceptEdits', 'dontAsk', 'bypassPermissions'];
const CODEX_SANDBOXES = ['read-only', 'workspace-write', 'danger-full-access'];
const REVIEW_TOOLS = ['Read', 'Grep', 'Glob', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)'];
const START = '<<<FINDINGS-START>>>';
const END = '<<<FINDINGS-END>>>';
/** 指摘の行番号は数行ずれるため、不具合の範囲の前後に認める幅。 */
const LINE_SLACK = 3;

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

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isRev = (v) => isText(v) && !v.startsWith('-');
/** `__` は実行の識別子の区切りに使う。 */
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v) && !v.includes('__');
const ID_RULE = '英数字と . _ - で指定してください（__ は使えません）';

function armProblems(a) {
  const at = `arms[${a.name}]`;
  return [
    [isId(a.name), `name は${ID_RULE}`],
    [a.runner === 'claude' || a.runner === 'codex', 'runner は claude か codex です'],
    [isText(a.model) && !a.model.startsWith('-'), 'model を指定してください（既定に任せると、後から比べられないため）'],
    [EFFORTS.includes(a.effort), `effort は ${EFFORTS.join(' / ')} のどれかです`],
    [a.overlay === undefined || (isText(a.overlay) && path.isAbsolute(a.overlay)), 'overlay は絶対パスで指定してください'],
    [a.remove === undefined || (Array.isArray(a.remove) && a.remove.every(isSafeRelative)), 'remove はリポジトリ内の相対パスで指定してください'],
    [a.permissionMode === undefined || PERMISSION_MODES.includes(a.permissionMode), `permissionMode は ${PERMISSION_MODES.join(' / ')} のどれかです`],
    [a.allowedTools === undefined || (Array.isArray(a.allowedTools) && a.allowedTools.every((t) => isText(t) && !t.startsWith('-'))), 'allowedTools は文字列の配列です'],
    [a.codexSandbox === undefined || CODEX_SANDBOXES.includes(a.codexSandbox), `codexSandbox は ${CODEX_SANDBOXES.join(' / ')} のどれかです`],
  ].filter(([ok]) => !ok).map(([, message]) => `${at}: ${message}`);
}

const isDefect = (e) => Boolean(e) && isSafeRelative(e.file) && Array.isArray(e.lines) && e.lines.length === 2 && e.lines.every(Number.isInteger) && e.lines[0] <= e.lines[1];

function taskProblems(t) {
  const rules = [[isId(t.id), `id は${ID_RULE}`], [isRev(t.base), 'base（起点のコミット）を指定してください']];
  if (t.kind === 'implement') {
    rules.push(
      [isText(t.prompt), 'prompt を指定してください'],
      [isRev(t.solution), 'solution（正解のコミット）を指定してください'],
      [Array.isArray(t.tests) && t.tests.length > 0 && t.tests.every(isSafeRelative), 'tests（正解のテストの相対パス）を指定してください'],
      [Array.isArray(t.verify) && t.verify.length > 0 && t.verify.every(isText), 'verify（採点コマンド）を指定してください'],
      [t.allowedPaths === undefined || (Array.isArray(t.allowedPaths) && t.allowedPaths.every(isSafeRelative)), 'allowedPaths は相対パスの配列です'],
    );
  } else if (t.kind === 'review') {
    rules.push(
      [isRev(t.head), 'head（レビューする変更のコミット）を指定してください'],
      [Array.isArray(t.expected) && t.expected.every(isDefect), 'expected は {file, lines:[開始, 終了]} の配列です（不具合の無い変更なら空）'],
    );
  } else {
    rules.push([false, 'kind は implement か review です']);
  }
  return rules.filter(([ok]) => !ok).map(([, message]) => `tasks[${t.id}]: ${message}`);
}

/** タスク集の誤りを文字列の配列で返す。空なら正しい。 */
function suiteProblems(suite, suitePath) {
  const errors = [];
  const need = (ok, message) => { if (!ok) errors.push(message); };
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

  return [...errors, ...arms.flatMap(armProblems), ...tasks.flatMap(taskProblems)];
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

/** 開始の記録のうち、終わりの記録が無いもの（中断された実行）を、費用の分からない障害に直す。 */
function settleRecords(records) {
  const attempt = (r) => `${keyOf(r)} ${r.at}`;
  const finished = new Set(records.filter((r) => r.status !== 'started').map(attempt));
  return records
    .filter((r) => r.status !== 'started' || !finished.has(attempt(r)))
    .map((r) => (r.status === 'started' ? { ...r, status: 'infra', reason: '途中で中断された' } : r));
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

/** 採点と準備のコマンドはエージェントの書いたコードを動かすので、認証情報らしい環境変数を渡さない。 */
function commandEnv(env) {
  return Object.fromEntries(Object.entries(childEnv(env)).filter(([k]) => !/TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|ACCESS_KEY|PRIVATE_KEY/i.test(k)));
}

/** 値の中の文字列をすべて取り出す。JSON のままだと、改行のエスケープがパスの直前の文字に見える。 */
function stringsOf(v) {
  if (typeof v === 'string') return [v];
  return v && typeof v === 'object' ? Object.values(v).flatMap(stringsOf) : [];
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

function emptyTranscript() {
  return { text: '', costUsd: null, outputTokens: null, model: null, denials: 0, actions: [], overBudget: false, infra: null };
}

function readClaude(events) {
  const out = emptyTranscript();
  const content = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message?.content || []);
  out.actions = content.filter((c) => c.type === 'tool_use').flatMap((c) => stringsOf(c.input));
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

function readCodex(events) {
  const out = emptyTranscript();
  const items = events.filter((e) => e.type === 'item.completed' && e.item).map((e) => e.item);
  out.text = items.filter((i) => i.type === 'agent_message').pop()?.text ?? '';
  out.actions = items.filter((i) => i.type !== 'agent_message' && i.type !== 'reasoning').flatMap(({ aggregated_output: _output, ...action }) => stringsOf(action));
  const done = events.filter((e) => e.type === 'turn.completed').pop();
  out.outputTokens = done?.usage?.output_tokens ?? null;
  // サンドボックスを起動できないと、全コマンドが失敗したまま応答だけが返る。
  if (items.some((i) => i.type === 'command_execution' && i.exit_code !== 0 && /^bwrap: /.test(i.aggregated_output || ''))) {
    out.infra = 'codex のサンドボックスを起動できません（codexSandbox を見直す）';
  } else if (!done) out.infra = 'codex の完了の行がありません';
  return out;
}

/** 実行ログから、最終応答・費用・トークン数・エージェントの操作を取り出す。infra は、設定の良し悪しと関係ない失敗の理由。 */
function readTranscript(runner, stdout) {
  const events = parseEvents(stdout);
  return runner === 'claude' ? readClaude(events) : readCodex(events);
}

/** 正解に近づける場所を操作していたら、そのパスを返す。 */
function findLeak(actions, forbidden) {
  return forbidden.find((p) => actions.some((a) => {
    for (let i = a.indexOf(p); i !== -1; i = a.indexOf(p, i + 1)) {
      // `/repo` を探して、`/repo-docs` や `/tmp/x/src/repo` に当たらないようにする。`../../repo` と `-f/repo` には当てる。
      if (!/[\w.-]/.test(a[i + p.length] || '') && (!/[\w-]/.test(a[i - 1] || '') || /(?:^|[\s"'])-[\w-]*$/.test(a.slice(Math.max(0, i - 40), i)))) return true;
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

module.exports = {
  suiteProblems, isInside, isText, planRuns, keyOf, settleRecords, pendingRuns, spentUsd, buildPrompt, buildCommand, childEnv,
  commandEnv, readTranscript, findLeak, parseFindings, gradeReview, outOfScope, wilson, summarize, renderReport, START, END,
};
