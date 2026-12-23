#!/usr/bin/env node
// anytime-dev-cycle の Codex 委譲可否を客観入力から判定する。
//
// 使い方（ワークスペースルートで実行）:
//   node delegation-triage.cjs --paths <p1,p2,...> --files <n> --lines <n>
//     [--severity low|medium|high] [--verify "<cmd>"] [--interactive-design "<理由>"]
//     [--manual-verify "<理由>"] [--doc-only "<理由>"]
//     [--workspace <dir>] [--json]
//
// 終了コード: 0 = 判定成功（main / codex / replan 共通）/ 2 = 引数不備

const fs = require('node:fs');
const path = require('node:path');

const NPM_LIFECYCLE_SHORTHANDS = new Set(['test', 'start', 'stop', 'restart']);

const USAGE =
  '使い方: node delegation-triage.cjs --paths <p1,p2,...> --files <n> --lines <n> ' +
  '[--severity low|medium|high] [--verify "<cmd>"] [--interactive-design "<理由>"] ' +
  '[--manual-verify "<理由>"] [--doc-only "<理由>"] ' +
  '[--workspace <dir>] [--json]';

class ArgumentError extends Error {}

/** CLI 引数を検証済みの入力値へ変換する。 */
function parseArgs(argv) {
  const values = {};
  const valueOptions = new Set([
    '--paths',
    '--files',
    '--lines',
    '--severity',
    '--verify',
    '--manual-verify',
    '--doc-only',
    '--interactive-design',
    '--workspace',
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const option = argv[i];
    if (option === '--json') {
      values.json = true;
      continue;
    }
    if (!valueOptions.has(option)) throw new ArgumentError(`未知のオプションです: ${option}`);
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
      throw new ArgumentError(`${option} の値がありません`);
    }
    values[option] = argv[i + 1];
    i += 1;
  }

  const parseCount = (option) => {
    if (!(option in values)) throw new ArgumentError(`${option} は必須です`);
    const number = Number(values[option]);
    if (!Number.isFinite(number) || number < 0) {
      throw new ArgumentError(`${option} は 0 以上の数値で指定してください`);
    }
    return number;
  };

  const severity = values['--severity'] ?? 'low';
  if (!['low', 'medium', 'high'].includes(severity)) {
    throw new ArgumentError(`--severity の値が不正です: ${severity}`);
  }

  return {
    paths: (values['--paths'] ?? '').split(',').map((p) => p.trim()).filter(Boolean),
    files: parseCount('--files'),
    lines: parseCount('--lines'),
    severity,
    verify: values['--verify'] ?? null,
    manualVerify: values['--manual-verify'] ?? null,
    docOnly: values['--doc-only'] ?? null,
    interactiveDesign: values['--interactive-design'] ?? null,
    workspace: path.resolve(values['--workspace'] ?? process.cwd()),
    json: values.json === true,
  };
}

function readPackageJson(packageJsonPath) {
  let raw;
  try {
    raw = fs.readFileSync(packageJsonPath, 'utf8');
  } catch {
    // 不在は探索の正常系（呼び出し元が候補パスを総当たりする）。ログを出さない。
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    // 破損は診断すべき異常。不在と同じ null へ潰すが、識別子付きで stderr へ残す
    // （stdout は判定結果の契約なので汚さない）。
    console.error(`[delegation-triage] package.json の解析に失敗: ${packageJsonPath}: ${error.message}`);
    return null;
  }
}

/** packages 直下から、ディレクトリ名または package.json の name で package を探す。 */
function findWorkspacePackage(workspace, packageRef) {
  const packagesDir = path.join(workspace, 'packages');
  const direct = path.join(packagesDir, packageRef, 'package.json');
  if (fs.existsSync(direct)) return readPackageJson(direct);
  // npm の -w はディレクトリのパスも受け付ける。
  const byPath = path.resolve(workspace, packageRef, 'package.json');
  if (fs.existsSync(byPath)) return readPackageJson(byPath);
  if (!fs.existsSync(packagesDir)) return null;

  for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const packageJson = readPackageJson(path.join(packagesDir, entry.name, 'package.json'));
    if (packageJson?.name === packageRef) return packageJson;
  }
  return null;
}

function unquote(value) {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function verifyResult(available) {
  return { available, checked: true, status: available ? 'ok' : 'ng' };
}

/** 検証コマンドを機械検査し、認識不能な書式は checked=false で通過させる。 */
function checkVerifyCommand(command, workspace) {
  if (typeof command !== 'string' || command.trim() === '') {
    return { available: false, checked: false, status: 'ng' };
  }
  const unchecked = { available: true, checked: false, status: 'unchecked' };

  // 先頭の `cd <dir> &&` だけは移動先を起点にして読む。それ以外の連結は一部しか
  // 検査できないため、ok と言わず unchecked にする。
  const cdMatch = /^cd\s+(\S+)\s*&&\s*(.+)$/.exec(command.trim());
  const baseDir = cdMatch ? path.resolve(workspace, unquote(cdMatch[1])) : workspace;
  const body = cdMatch ? cdMatch[2].trim() : command.trim();
  if (!fs.existsSync(baseDir)) return verifyResult(false);
  if (/[;|&]/.test(body)) return unchecked;

  // `npm run <script>` に加え、lifecycle 省略形（`npm test` 等）も解決する。
  // Why not: 省略形を任意の語へ広げない — `npm install -w <pkg>` を script 名と誤読し、
  // scripts に install が無いだけで E3（検証手段なし）へ倒れてしまうため、集合で限定する。
  const npmMatch = /^npm\s+(run\s+)?([^\s-]\S*)(?:\s+(?:-w|--workspace)(?:\s+|=)(\S+))?(?:\s+--(?:\s.*)?)?$/.exec(body);
  if (npmMatch && (npmMatch[1] !== undefined || NPM_LIFECYCLE_SHORTHANDS.has(npmMatch[2]))) {
    const packageJson =
      npmMatch[3] === undefined
        ? readPackageJson(path.join(baseDir, 'package.json'))
        : findWorkspacePackage(workspace, unquote(npmMatch[3]));
    return verifyResult(typeof packageJson?.scripts?.[npmMatch[2]] === 'string');
  }

  // Why not: `(.+)$` で受けない — 対象パスの後ろに続くフラグ（`-p tsconfig.json --noEmit`・
  // `jest <path> --coverage`）までキャプチャに入り、実在するファイルを不在と誤判定して
  // E3（検証手段が実行不能）へ倒れる。パス相当の 1 トークンだけを実在チェックに使う。
  const jestMatch = /^npx\s+jest\s+(\S+)/.exec(body);
  const tscMatch = /^npx\s+tsc\s+(?:--noEmit\s+)?-p\s+(\S+)/.exec(body);
  const target = jestMatch?.[1] ?? tscMatch?.[1];
  // フラグ（`--coverage`）やテスト名のパターン（`rotation`）はパスではないため、不在と断定しない。
  const isPath = target !== undefined && !target.startsWith('-') && (/[./]/.test(target) || tscMatch !== null);
  if (isPath) {
    const exists = fs.existsSync(path.resolve(baseDir, unquote(target)));
    // Why not: jest の不在を ng にしない — 位置引数は正規表現で、「.」や「/」を含む有効な
    // パターン（delegation.test・src/rotation）を実行不能と断定し、段3 へ差し戻してしまう。
    if (!exists && tscMatch === null) return unchecked;
    return verifyResult(exists);
  }

  return unchecked;
}

/** E1 → E5 → E6 → 検証 → E4 → E2 の順で委譲可否を判定する。 */
function decideDelegation(inputs) {
  let exclusion = null;
  let verify = { checked: false, status: 'unchecked' };

  if (inputs.severity === 'high') {
    exclusion = 'E1';
  } else if (inputs.paths.length === 0) {
    exclusion = 'E5';
  } else if (typeof inputs.docOnly === 'string' && inputs.docOnly.trim() !== '') {
    exclusion = 'E6';
  } else if (typeof inputs.manualVerify === 'string' && inputs.manualVerify.trim() !== '') {
    exclusion = 'E3';
    verify = { checked: false, status: 'manual' };
  } else {
    if (typeof inputs.verify !== 'string' || inputs.verify.trim() === '') {
      throw new ArgumentError(
        '--verify は必須です。自動検証が無いタスクは --manual-verify "<理由>"、文書だけのタスクは --doc-only "<理由>" を指定してください',
      );
    }
    verify = checkVerifyCommand(inputs.verify, inputs.workspace);
    if (!verify.available) {
      return { decision: 'replan', exclusion: 'E3', verifyChecked: verify.checked, verifyStatus: 'ng' };
    }
    if (typeof inputs.interactiveDesign === 'string' && inputs.interactiveDesign.trim() !== '') {
      exclusion = 'E4';
    } else if (inputs.files <= 1 && inputs.lines < 20) {
      exclusion = 'E2';
    }
  }

  return {
    decision: exclusion === null ? 'codex' : 'main',
    exclusion,
    verifyChecked: verify.checked,
    verifyStatus: verify.status,
  };
}

const EXCLUSION_DESCRIPTIONS = {
  E1: '高重大度',
  E2: '小規模変更',
  E3: '人手のみ試験',
  E4: '対話的な設計判断あり',
  E5: '対象パス未確定',
  E6: '文書・規範文が成果物',
};

/** ルート宣言へ貼れる日本語 1 行を組み立てる。 */
function formatLine(result, inputs) {
  const detail = `files=${inputs.files} lines=${inputs.lines} severity=${inputs.severity} verify=${result.verifyStatus}`;
  if (result.decision === 'codex') {
    const caution =
      result.verifyStatus === 'unchecked' ? '※検証コマンドは未検査。委譲前に実行できることを確かめる' : '';
    return `実行手段: codex — 除外なし（${detail}）${caution}`;
  }
  if (result.decision === 'replan') {
    return `実行手段: 未定[E3] — 検証手段が実行不能。段3 の分解停止条件へ戻る（${detail}）`;
  }
  return `実行手段: main[${result.exclusion}] — ${EXCLUSION_DESCRIPTIONS[result.exclusion]}（${detail}）`;
}

function evaluate(inputs) {
  const result = decideDelegation(inputs);
  const publicInputs = {
    paths: inputs.paths,
    files: inputs.files,
    lines: inputs.lines,
    severity: inputs.severity,
    verify: inputs.verify,
    manualVerify: inputs.manualVerify ?? null,
    docOnly: inputs.docOnly ?? null,
    interactiveDesign: inputs.interactiveDesign,
  };
  return {
    decision: result.decision,
    exclusion: result.exclusion,
    verifyChecked: result.verifyChecked,
    inputs: publicInputs,
    line: formatLine(result, inputs),
  };
}

function main(argv) {
  try {
    const inputs = parseArgs(argv.slice(2));
    const output = evaluate(inputs);
    console.log(inputs.json ? JSON.stringify(output) : output.line);
    return 0;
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
  findWorkspacePackage,
  checkVerifyCommand,
  decideDelegation,
  formatLine,
  evaluate,
  main,
  USAGE,
};
