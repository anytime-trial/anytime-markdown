#!/usr/bin/env node
// anytime-dev-cycle の委譲契約を事前検査する。

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { checkVerifyCommand } = require('./delegation-triage.cjs');

const USAGE =
  '使い方: node delegation-contract-check.cjs --paths <p1,p2,...> --verify "<cmd>" ' +
  '[--forbid <p1,p2,...>] [--wall <分>] [--run-verify] [--workspace <dir>] [--json]';
const MIN_TIMEOUT_MINUTES = 20;
const MAX_TIMEOUT_MINUTES = 90;
const TIMEOUT_MULTIPLIER = 3;
const SECONDS_PER_MINUTE = 60;
const BASELINE_TIMEOUT_MS = 600000;
const BASELINE_MAX_BUFFER = 256 * 1024 * 1024;
const BASELINE_TAIL_LINES = 5;
const TEST_EXTENSIONS = ['ts', 'tsx', 'js', 'jsx', 'cjs', 'mjs'];
const TEST_SUFFIXES = ['test', 'spec'];

class ArgumentError extends Error {}

/** CLI 引数を検証済みの契約入力へ変換する。 */
function parseArgs(argv) {
  const values = {};
  const valueOptions = new Set(['--paths', '--verify', '--forbid', '--wall', '--workspace']);
  for (let i = 0; i < argv.length; i += 1) {
    const option = argv[i];
    if (option === '--run-verify' || option === '--json') {
      values[option] = true;
      continue;
    }
    if (!valueOptions.has(option)) throw new ArgumentError(`未知のオプションです: ${option}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new ArgumentError(`${option} の値がありません`);
    values[option] = value;
    i += 1;
  }

  const parseList = (option) => (values[option] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  const paths = parseList('--paths');
  const verify = values['--verify'];
  const wallMinutes = values['--wall'] === undefined ? null : Number(values['--wall']);
  if (paths.length === 0) throw new ArgumentError('--paths は必須です');
  if (!verify?.trim()) throw new ArgumentError('--verify は必須です');
  if (wallMinutes !== null && (!Number.isFinite(wallMinutes) || wallMinutes <= 0)) {
    throw new ArgumentError('--wall は 0 より大きい数値で指定してください');
  }

  return {
    paths,
    forbid: parseList('--forbid'),
    verify,
    wallMinutes,
    runVerify: values['--run-verify'] === true,
    workspace: path.resolve(values['--workspace'] ?? process.cwd()),
    json: values['--json'] === true,
  };
}

/** 実在しないパスや途中にファイルがあるパスは、情報なしとして扱う。 */
function statIfPresent(file) {
  try {
    return fs.statSync(file);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/** 各対象の実在と、新規作成先の親ディレクトリの実在を調べる。 */
function checkPaths(paths, workspace) {
  return paths.map((target) => {
    const absolute = path.resolve(workspace, target);
    let status = 'missing';
    if (statIfPresent(absolute)) status = 'exists';
    else if (statIfPresent(path.dirname(absolute))?.isDirectory()) status = 'new';
    return { path: target, status };
  });
}

/**
 * 正規化済みの範囲が対象と一致するか、対象を配下に含むかを調べる。
 * anytime-dev-audit の config-eval-core.cjs にある isInside と同じ判定の写し。
 * スキルは個別に配られるため import できない。
 */
function covers(scope, target) {
  const relative = path.relative(scope, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** 同一パスか、どちらかが他方を含む対象と禁止範囲の組を返す。 */
function findOverlaps(paths, forbid, workspace = process.cwd()) {
  const forbidden = forbid.map((entry) => ({ entry, absolute: path.resolve(workspace, entry) }));
  return paths.flatMap((target) => {
    const absolute = path.resolve(workspace, target);
    return forbidden
      .filter((scope) => covers(scope.absolute, absolute) || covers(absolute, scope.absolute))
      .map((scope) => ({ path: target, forbid: scope.entry }));
  });
}

/** 対象ファイルに対応する既存テストから、許可範囲外のものを返す。 */
function findUncoveredTests(paths, workspace) {
  const allowed = paths.map((entry) => path.resolve(workspace, entry));
  const candidates = new Set();
  for (const file of allowed) {
    if (/\.(?:test|spec)\./.test(path.basename(file)) || !statIfPresent(file)?.isFile()) continue;
    const { dir, name } = path.parse(file);
    for (const folder of [dir, path.join(dir, '__tests__')]) {
      for (const suffix of TEST_SUFFIXES) {
        for (const extension of TEST_EXTENSIONS) {
          const test = path.join(folder, `${name}.${suffix}.${extension}`);
          if (allowed.some((scope) => covers(scope, test)) || !statIfPresent(test)?.isFile()) continue;
          candidates.add(path.relative(workspace, test).split(path.sep).join('/'));
        }
      }
    }
  }
  return [...candidates].sort();
}

/** 見積りから上下限付きの推奨タイムアウト秒数を求める。 */
function recommendTimeoutSeconds(wallMinutes) {
  const estimated = wallMinutes == null ? MAX_TIMEOUT_MINUTES : wallMinutes * TIMEOUT_MULTIPLIER;
  const minutes = Math.min(MAX_TIMEOUT_MINUTES, Math.max(MIN_TIMEOUT_MINUTES, estimated));
  return Math.round(minutes * SECONDS_PER_MINUTE);
}

/** 検証コマンドが残した子孫プロセスを、プロセスグループごと止める。 */
function killProcessGroup(pid) {
  if (process.platform === 'win32' || !Number.isInteger(pid) || pid <= 0) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    // ESRCH は「グループが既に無い」という正常な結果なので黙って戻る。
    if (error.code !== 'ESRCH') {
      console.error(`[contract-check] 検証コマンドの子プロセスを止められない: pid=${pid}: ${error.message}`);
    }
  }
}

/**
 * 基準値の検証を実行し、終了状態と出力末尾を返す。
 * タイムアウト以外の失敗（出力の上限超過・シグナル終了）は failure に内容を入れる。
 */
function runBaseline(command, workspace, options = {}) {
  const spawn = options.spawn ?? spawnSync;
  const result = spawn(command, {
    shell: true,
    cwd: workspace,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? BASELINE_TIMEOUT_MS,
    maxBuffer: BASELINE_MAX_BUFFER,
    // Why not: 既定のままにしない — timeout が止めるのはシェルだけで、npm や jest の
    // ワーカーが残り、後から走る委譲先の検証と CPU・メモリを奪い合う。
    detached: process.platform !== 'win32',
  });
  const timedOut = result.error?.code === 'ETIMEDOUT';
  if (timedOut) killProcessGroup(result.pid);
  const tail = [result.stdout, result.stderr].join('\n').split(/\r?\n/)
    .filter((line) => line.trim() !== '').slice(-BASELINE_TAIL_LINES);
  const base = { exitCode: timedOut ? null : (result.status ?? null), timedOut, tail };
  if (timedOut) return base;
  if (result.error) return { ...base, exitCode: null, failure: `${result.error.code}: ${result.error.message}` };
  if (result.signal != null) return { ...base, exitCode: null, failure: `シグナル ${result.signal} で終了` };
  return base;
}

/** 契約の不備、基準値、推奨タイムアウトを報告する。 */
function evaluateContract(inputs, deps = {}) {
  const { paths, forbid, verify, wallMinutes, runVerify, workspace } = inputs;
  const checkedPaths = checkPaths(paths, workspace);
  const newCount = checkedPaths.filter((entry) => entry.status === 'new').length;
  const errors = checkedPaths.filter((entry) => entry.status === 'missing')
    .map((entry) => `対象パスと親ディレクトリが存在しない: ${entry.path}`);
  for (const overlap of findOverlaps(paths, forbid, workspace)) {
    errors.push(`対象パスが禁止範囲と重なる: ${overlap.path}（禁止: ${overlap.forbid}）`);
  }
  const warnings = findUncoveredTests(paths, workspace).map((test) => `許可漏れの候補: ${test}`);
  const { status } = checkVerifyCommand(verify, workspace);
  let baseline = null;
  if (status === 'ng') {
    errors.push(`検証コマンドが実行不能: ${verify}`);
  } else if (runVerify) {
    const run = deps.runBaseline ?? runBaseline;
    baseline = run(verify, workspace);
    if (baseline.timedOut) {
      errors.push('基準値の実行がタイムアウト');
    } else if (baseline.failure) {
      errors.push(`基準値を実行できない: ${baseline.failure}`);
    } else if (baseline.exitCode !== 0) {
      warnings.push(`基準値が着手前から失敗（exit=${baseline.exitCode}）。検証コマンドを直すか、基準値を委任プロンプトに書く`);
    }
  } else if (status === 'unchecked') {
    warnings.push('検証コマンドは未検査。--run-verify で実行を確認する');
  }

  const ok = errors.length === 0;
  const timeoutSeconds = recommendTimeoutSeconds(wallMinutes);
  const lines = [
    `[contract-check] ${ok ? 'OK' : 'NG'}`,
    `  - 対象パス: ${paths.length} 件（新規 ${newCount} 件）`,
    ...errors.map((message) => `  - NG: ${message}`),
    ...warnings.map((message) => `  - 警告: ${message}`),
  ];
  if (baseline) {
    lines.push(`  - 基準値: exit=${baseline.exitCode} — ${baseline.tail.at(-1) ?? '出力なし'}`);
  }
  const reason = wallMinutes == null
    ? '見積りなしのため上限'
    : `見積り ${wallMinutes} 分の ${TIMEOUT_MULTIPLIER} 倍。下限 ${MIN_TIMEOUT_MINUTES} 分・上限 ${MAX_TIMEOUT_MINUTES} 分`;
  lines.push(`  - timeout: ${timeoutSeconds} 秒（${reason}）`);
  return { ok, errors, warnings, baseline, timeoutSeconds, lines };
}

/** CLI の出力と終了コードを返す。 */
function main(argv) {
  try {
    const inputs = parseArgs(argv.slice(2));
    const result = evaluateContract(inputs);
    console.log(inputs.json ? JSON.stringify(result) : result.lines.join('\n'));
    return result.ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error;
    console.error(`引数エラー: ${error.message}\n${USAGE}`);
    return 2;
  }
}

if (require.main === module) process.exit(main(process.argv));

module.exports = {
  ArgumentError,
  parseArgs,
  checkPaths,
  findOverlaps,
  findUncoveredTests,
  recommendTimeoutSeconds,
  runBaseline,
  evaluateContract,
  main,
};
