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

const {
  suiteProblems, isInside, isText, planRuns, keyOf, settleRecords, pendingRuns, spentUsd, buildPrompt, buildCommand, childEnv, commandEnv, readTranscript, findLeak, parseFindings, gradeReview, outOfScope, summarize, renderReport,
} = require('./config-eval-core.cjs');

/** 続けて失敗したら、残りも失敗するとみて止める。 */
const MAX_CONSECUTIVE_INFRA = 3;
const KILL_GRACE_MS = 3000;
const MAX_OUTPUT_CHARS = 64 * 1024 * 1024;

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

/** 途中のシンボリックリンクをたどって、作業フォルダの外を消す・書くのを防ぐ。 */
function assertParentInside(ws, target) {
  let parent = path.dirname(target);
  while (!fs.lstatSync(parent, { throwIfNoEntry: false })) parent = path.dirname(parent);
  if (!isInside(fs.realpathSync(parent), fs.realpathSync(ws))) throw new Error(`作業フォルダの外を指すリンクの先は扱えません: ${path.relative(ws, target)}`);
}

/** overlay を重ね、写したリンクを返す。リンクはそのまま写す（絶対パスに直すと、エージェントの書き込みが元の overlay に届く）。 */
function copyOverlay(root, ws, rel = '') {
  const links = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const p = path.join(rel, e.name);
    if (p === '.git') continue;
    const src = path.join(root, p);
    const dest = path.join(ws, p);
    assertParentInside(ws, dest);
    const current = fs.lstatSync(dest, { throwIfNoEntry: false });
    if (e.isDirectory()) {
      if (current?.isSymbolicLink()) throw new Error(`overlay のフォルダと同じ場所にリンクがあります。remove に加えてください: ${p}`);
      if (current && !current.isDirectory()) fs.rmSync(dest);
      fs.mkdirSync(dest, { recursive: true });
      links.push(...copyOverlay(root, ws, p));
      continue;
    }
    if (current) fs.rmSync(dest, { recursive: true });
    if (!e.isSymbolicLink()) {
      fs.copyFileSync(src, dest);
      continue;
    }
    const link = fs.readlinkSync(src);
    if (path.isAbsolute(link) || !isInside(path.resolve(path.dirname(src), link), root)) throw new Error(`overlay の外を指すリンクは使えません: ${p}`);
    fs.symlinkSync(link, dest);
    links.push(dest);
  }
  return links;
}

/** 起点にあるリンクを経由して外を指す場合があるので、重ね終えた後の実際の行き先を確かめる。 */
function assertLinksInside(ws, links) {
  for (const link of links) {
    const target = path.resolve(fs.realpathSync(path.dirname(link)), fs.readlinkSync(link));
    assertParentInside(ws, target);
    if (fs.existsSync(target) && !isInside(fs.realpathSync(target), fs.realpathSync(ws))) throw new Error(`作業フォルダの外を指すリンクになります: ${path.relative(ws, link)}`);
  }
}

function applyArm(ws, arm) {
  for (const p of arm.remove || []) {
    const target = path.join(ws, p);
    assertParentInside(ws, target);
    fs.rmSync(target, { recursive: true, force: true });
  }
  if (arm.overlay) assertLinksInside(ws, copyOverlay(arm.overlay, ws));
}

const liveTemps = new Set();

function withWorkspace(fn) {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'config-eval-'));
  liveTemps.add(tmp);
  const ws = path.join(tmp, 'work');
  fs.mkdirSync(ws);
  return Promise.resolve().then(() => fn(ws, tmp)).finally(() => {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    liveTemps.delete(tmp);
  });
}

/** 作業フォルダを作り、最後のコミットを返す。 */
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
    assertParentInside(ws, file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.rmSync(file, { recursive: true, force: true });
    fs.writeFileSync(file, content);
  }
}

/** 準備を終えた状態を、採点の基準のツリーとして記録する。準備が変えた分を、エージェントの変更に数えないため。 */
function snapshot(ws) {
  git(ws, ['add', '-A']);
  const tree = git(ws, ['write-tree']).trim();
  git(ws, ['reset', '-q']);
  return tree;
}

function changedFiles(ws, base) {
  git(ws, ['add', '-A']);
  return git(ws, ['diff', '--cached', '--name-only', '-z', '--no-renames', base]).split('\0').filter(Boolean);
}

/** スキルは単独で配布され import できないため、anytime-cross-review/codex-review.cjs の同名の処理と重複する。直すときは両方を直す。 */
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
function runProcess({ file, args, cwd, input = '', timeoutMs, shell = false, env = childEnv(process.env) }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(file, args, { cwd, shell, env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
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

/** コマンドを順に実行し、失敗したものを返す。すべて成功なら null。broken は、合否を決められない失敗（時間切れ・起動の失敗。126 と 127 はシェルがコマンドを起動できないとき）。 */
async function firstFailure(commands, ws, timeoutMs) {
  for (const command of commands) {
    const r = await runProcess({ file: command, args: [], shell: true, cwd: ws, timeoutMs, env: commandEnv(process.env) });
    if (r.code !== 0 || r.aborted) return { command, detail: r.aborted || r.error || `exit ${r.code}`, output: `${r.stdout}\n${r.stderr}`.slice(-2000), broken: Boolean(r.aborted || r.error) || r.code === 126 || r.code === 127 };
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
  for (const arm of suite.arms.filter((a) => a.overlay || a.remove)) {
    try {
      await withWorkspace((ws, tmp) => { prepareWorkspace(suite, task, arm, ws, tmp); });
    } catch (e) {
      return `設定 ${arm.name} を適用できない: ${e.message}`;
    }
  }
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
      if (failure?.broken) return `${label}: 採点を終えられない: ${failure.command}（${failure.detail}）`;
      if (!wantPass && !failure) return `${label}で採点に通る（何もしなくても成功になる）`;
      return null;
    });
    if (problem) return problem;
  }
  return null;
}

/** 1 回分を実行して採点する。status は pass / fail / infra（障害）/ leak（正解への接触）。 */
async function executeRun(suite, run, { outDir, forbidden, agent = runProcess, onLaunch = () => {} }) {
  const arm = suite.arms.find((a) => a.name === run.arm);
  const task = suite.tasks.find((t) => t.id === run.task);
  const timeoutMs = suite.timeoutMinutes * 60000;
  const record = { ...run, launched: false, status: 'infra', reason: null, costUsd: null, outputTokens: null, seconds: null };
  return withWorkspace(async (ws, tmp) => {
    prepareWorkspace(suite, task, arm, ws, tmp);
    const setup = await firstFailure(setupCommands(suite, task), ws, timeoutMs);
    if (setup) return { ...record, reason: `準備に失敗: ${setup.command}（${setup.detail}）` };
    const base = snapshot(ws);
    record.launched = true;
    onLaunch({ ...record, status: 'started' });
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
    if (failure?.broken) return { ...record, reason: `採点を終えられない: ${failure.command}（${failure.detail}）` };
    return { ...record, status: failure ? 'fail' : 'pass', reason: failure ? `${failure.command}（${failure.detail}）` : null };
  });
}

/** 残りの実行を回す。費用の上限・障害の連続で止める。戻り値は止めた理由（最後まで進めば null）。 */
async function runAll(suite, runs, { records, append, concurrency, execute, logger }) {
  const queue = [...runs];
  let inFlight = 0;
  // 設定ごとに数える。1 つの設定だけが壊れていても止めるため。
  const consecutiveInfra = new Map();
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
      const run = { ...queue.shift(), at: new Date().toISOString() };
      if (isClaude) inFlight += 1;
      let record;
      try {
        record = await execute(run);
      } catch (e) {
        record = { ...run, launched: true, status: 'infra', reason: `採点の処理で失敗: ${e.message}`, costUsd: null, outputTokens: null, seconds: null };
      }
      if (isClaude) inFlight -= 1;
      records.push(record);
      append(record);
      logger(`${keyOf(record)}: ${record.status}${record.reason ? `（${record.reason}）` : ''} 残り ${queue.length}`);
      const streak = record.status === 'infra' ? (consecutiveInfra.get(run.arm) || 0) + 1 : 0;
      consecutiveInfra.set(run.arm, streak);
      if (streak >= MAX_CONSECUTIVE_INFRA) stopped = `設定 ${run.arm} で障害が ${MAX_CONSECUTIVE_INFRA} 回続いた: ${record.reason}`;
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

/** タスク集を読み、repo を git のルートの実体に直す。サブフォルダやリンクのままだと、正解の場所を守れない。 */
function loadSuite(suitePath) {
  const raw = fs.readFileSync(suitePath, 'utf8');
  const suite = JSON.parse(raw);
  const given = suite?.repo;
  if (isText(given) && path.isAbsolute(given)) suite.repo = fs.realpathSync(git(given, ['rev-parse', '--show-toplevel']).trim());
  const errors = suiteProblems(suite, fs.realpathSync(suitePath));
  if (errors.length > 0) throw new Error(`タスク集に誤りがあります:\n- ${errors.join('\n- ')}`);
  // 途中でタスクや設定の中身が変わった結果を、混ぜて集計しないために使う。
  const hash = createHash('sha256').update(raw);
  for (const a of suite.arms) if (a.overlay) hashDir(hash, a.overlay);
  return { suite, given, hash: hash.digest('hex') };
}

/** ブランチ名や HEAD は後で動くので、check の時点のコミットに固定する。 */
function resolveRevisions(suite) {
  return Object.fromEntries(suite.tasks.map((t) => [t.id, Object.fromEntries(['base', 'head', 'solution'].filter((k) => t[k])
    .map((k) => [k, git(suite.repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${t[k]}^{commit}`]).trim()]))]));
}

/** エージェントが触れたら無効にする場所。別の worktree からも正解を読めるので含める。 */
function forbiddenPaths(suite, given, suitePath, outDir) {
  const worktrees = git(suite.repo, ['worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  const gitDir = path.resolve(suite.repo, git(suite.repo, ['rev-parse', '--git-common-dir']).trim());
  const listed = [given, suite.repo, gitDir, ...worktrees, path.dirname(suitePath), path.dirname(fs.realpathSync(suitePath)), outDir, ...(suite.forbiddenPaths || [])];
  const real = listed.filter((p) => fs.existsSync(p)).map((p) => fs.realpathSync(p));
  const all = [...new Set([...listed, ...real].map((p) => path.resolve(p)))];
  const tmp = fs.realpathSync(os.tmpdir());
  const tooWide = all.find((p) => isInside(tmp, p));
  if (tooWide) throw new Error(`一時フォルダを含む場所は禁止できません（全部の実行が無効になる）。専用のフォルダに置いてください: ${tooWide}`);
  return all;
}

/** 同じ結果のフォルダへの二重起動を防ぐ。承認した回数と費用の上限を、2 つのプロセスが別々に使うのを避ける。 */
function acquireLock(outDir) {
  const file = path.join(outDir, 'run.lock');
  try {
    fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    // 古いロックを自動で消すと、同時に起動した 2 つが両方とも取れてしまう。
    throw new Error(`別の run が動いています（pid ${fs.readFileSync(file, 'utf8')}）。動いていなければ、このファイルを消してください: ${file}`);
  }
  return () => fs.rmSync(file, { force: true });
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

async function checkCommand(suite, hash, outDir, log) {
  if (readRecords(outDir).length > 0) throw new Error(`結果が既にあります。別の --out を指定してください: ${outDir}`);
  const checkFile = path.join(outDir, 'check.json');
  fs.mkdirSync(path.join(outDir, 'logs'), { recursive: true });
  fs.rmSync(checkFile, { force: true });
  const revisions = resolveRevisions(suite);
  let bad = 0;
  for (const task of suite.tasks) {
    const problem = await checkTask(suite, { ...task, ...revisions[task.id] });
    if (problem) bad += 1;
    log(`${task.id}: ${problem || 'OK'}`);
  }
  if (bad > 0) return 1;
  fs.writeFileSync(checkFile, JSON.stringify({ hash, revisions }));
  const n = planRuns(suite).length;
  const claudeRuns = suite.arms.filter((a) => a.runner === 'claude').length * suite.tasks.length * suite.runs;
  process.stdout.write(`実行回数: ${n}（Claude ${claudeRuns} / Codex ${n - claudeRuns}）\nClaude の費用の上限: $${Math.min(suite.maxCostUsd, claudeRuns * suite.maxCostPerRunUsd).toFixed(2)}\n${n > claudeRuns ? 'Codex の費用は取得できず、上限も掛からない\n' : ''}`);
  return 0;
}

async function runCommand(suite, args, forbidden, log) {
  const release = acquireLock(args.out);
  for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
    process.on(signal, () => {
      for (const c of liveChildren) killGroup(c, 'SIGKILL');
      for (const t of liveTemps) fs.rmSync(t, { recursive: true, force: true, maxRetries: 3 });
      release();
      process.exit(code);
    });
  }
  try {
    const records = settleRecords(readRecords(args.out));
    const pending = pendingRuns(suite, records);
    if (Number(args['approved-runs']) !== pending.length) {
      throw new Error(`残りの実行は ${pending.length} 回です。利用者の承認を得て --approved-runs ${pending.length} を付けてください`);
    }
    const append = (r) => fs.appendFileSync(path.join(args.out, 'results.jsonl'), `${JSON.stringify(r)}\n`);
    const stopped = await runAll(suite, pending, {
      records, append, concurrency: args.concurrency, logger: log,
      execute: (run) => executeRun(suite, run, { outDir: args.out, forbidden, onLaunch: append }),
    });
    if (stopped) log(`途中で止めました: ${stopped}`);
  } finally {
    release();
  }
}

async function main(argv) {
  const log = (m) => process.stderr.write(`[${new Date().toISOString()}] [INFO] ${m}\n`);
  const args = parseArgs(argv);
  const { suite, given, hash } = loadSuite(args.suite);
  let outParent = args.out;
  while (!fs.existsSync(outParent)) outParent = path.dirname(outParent);
  if (isInside(fs.realpathSync(outParent), suite.repo)) throw new Error('--out は repo の外を指定してください');
  const forbidden = forbiddenPaths(suite, given, args.suite, args.out);
  if (args.command === 'check') return checkCommand(suite, hash, args.out, log);

  const checkFile = path.join(args.out, 'check.json');
  const checked = fs.existsSync(checkFile) ? JSON.parse(fs.readFileSync(checkFile, 'utf8')) : null;
  if (checked?.hash !== hash) {
    throw new Error('このタスク集は check を通っていません（または check の後に変わりました）。新しい --out で check からやり直してください');
  }
  suite.tasks = suite.tasks.map((t) => ({ ...t, ...checked.revisions[t.id] }));
  if (args.command === 'run') await runCommand(suite, args, forbidden, log);
  const summary = summarize(suite, settleRecords(readRecords(args.out)));
  const report = renderReport(suite, summary);
  fs.writeFileSync(path.join(args.out, 'report.md'), report);
  process.stdout.write(report);
  return summary.arms.some((a) => a.valid < a.planned) ? 2 : 0;
}

module.exports = { checkTask, executeRun, runAll, runProcess, parseArgs, main };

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
