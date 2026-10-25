#!/usr/bin/env node
// check-test-collection.mjs — 「テストファイルが存在するのに、どの jest 設定にも収集されていない」
// 状態を検出する CI ゲート。
//
// 背景: jest の収集漏れは「テストが落ちる」ではなく「スイートがそもそも起動しない」形で
// 現れる。総数が減るだけなのでサマリを眺めても気づけない。実例として trail-viewer の
// testMatch が `*.test.ts` だけを見ており、`*.test.tsx` が 1 件も収集されていなかった
// （`useC4GhostEdges.test.tsx` は追加以来一度も実行されていなかった）。
//
// 収集判定は自前でグロブを再実装せず `jest --listTests` に委ねる。パターンの解釈を
// 二重実装すると、ゲートと本番の収集条件が静かにずれる。
//
// 併せて「jest 設定はあるが CI が呼ばないパッケージ」も検出する。収集されていても
// ci.yml のどのステップ（coverage-remaining action の ALL を含む）からも実行されなければ、
// 同じく沈黙する。実例として 13 パッケージ・2,911 件のテストが CI で一度も走っておらず、
// Windows の Git Bash cwd 修正に付けた回帰テストも CI では実行されていなかった。
//
// 使い方: node scripts/check-test-collection.mjs [repoRoot]
//   終了コード: 収集漏れ・CI 未実行パッケージ・収集失敗のいずれかを検出したら 1。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** テストとみなすファイル名。jest 既定（`*.test.*` / `*.spec.*`）に合わせる。 */
const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|js|jsx|cjs|mjs)$/;

/** 走査対象から外すディレクトリ名（生成物・依存・別チェックアウト）。 */
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'out', 'build', '.next', 'coverage', '.worktrees', '.git',
]);

const JEST_CONFIG_NAMES = ['jest.config.js', 'jest.config.cjs', 'jest.config.mjs'];

/**
 * jest 以外のランナーが動かすテスト。**除外理由を必ず添える**（理由を書けない除外は
 * 収集漏れの隠蔽と区別できない）。
 */
export const ALLOWLIST = [
  {
    prefix: 'packages/web-app/e2e/',
    reason: 'Playwright E2E（playwright.config.ts が収集する）',
  },
  {
    prefix: 'packages/web-app/e2e-acceptance/',
    reason: 'Playwright 受け入れ試験',
  },
  {
    prefix: 'packages/vscode-markdown-extension/src/test/',
    reason: '@vscode/test-electron 上の mocha 統合テスト（vscode モジュールを import する）',
  },
];

/** CI 以外で実行を保証するパッケージ。除外する場合は理由を必ず添える。 */
export const CI_RUN_ALLOWLIST = [];

/** coverage-remaining の ALL から行継続を展開してパッケージ名を取り出す。 */
export function parseCoverageRemainingPackages(actionYamlText) {
  const match = actionYamlText.match(/^\s*ALL\s*=\s*"([^"]*)"/m);
  if (!match) throw new Error('coverage-remaining の ALL が見つからない');
  const names = match[1].replace(/\\\r?\n/g, ' ').trim();
  return names ? names.split(/\s+/) : [];
}

/**
 * `run` の値だけを取り出す。ブロック形式では次の同階層キーまでを含める。
 * シェルのコメント行は除く（`# jest は後で` のような記述を実行と数えない）。
 */
function runOfStep(step) {
  const lines = step.split('\n');
  const index = lines.findIndex((line) => /^\s*run\s*:/.test(line));
  if (index < 0) return '';
  const line = lines[index];
  const indent = line.match(/^\s*/)[0].length;
  const value = [line.replace(/^\s*run\s*:\s*/, '')];
  for (const next of lines.slice(index + 1)) {
    if (next.trim() && next.match(/^\s*/)[0].length <= indent) break;
    value.push(next);
  }
  return value.filter((l) => !l.trim().startsWith('#')).join('\n');
}

/** ステップの単一行キーの値を返す（引用符は外す）。無ければ undefined。 */
function scalarOfStep(step, key) {
  const m = step.match(new RegExp(`^\\s*${key}:\\s*(.*)$`, 'm'));
  return m?.[1].trim().replace(/^['"]|['"]$/g, '');
}

/** `if: false` など、条件式を評価しなくても決して走らないと分かるステップか。 */
function isNeverRun(step) {
  const cond = scalarOfStep(step, 'if');
  return cond === 'false' || /^\$\{\{\s*false\s*\}\}$/.test(cond ?? '');
}

/** jest を起動するコマンドか。`npm run test:e2e` のような別 script は数えない。 */
const JEST_RUN_RE = /\bjest\b(?!\s+--(?:listTests|version)\b)|\bnpm\s+(?:run\s+)?test(?=\s|$|;|&|\|)/m;

/**
 * CI の各ステップからテスト起動パッケージと coverage-remaining の使用を読む。
 *
 * `if:` の条件式は評価しない（`false` リテラルだけ除く）。現状のテストステップは
 * master 向け PR 限定であり、本ゲートが保証するのは「ci.yml のどこかで実行される」まで。
 * develop の段階で回るかは保証しない。
 */
export function parseWorkflowTestPackages(workflowYamlText) {
  const steps = workflowYamlText.split(/^\s*- (?=(?:name|uses|run|id):)/m).slice(1);
  const packages = new Set();
  let usesCoverageRemaining = false;
  const coverageRemainingExclude = new Set();
  for (const step of steps) {
    if (isNeverRun(step)) continue;
    if (/^\s*uses:\s*['"]?\.\/\.github\/actions\/coverage-remaining(?:['"]|\s|$)/m.test(step)) {
      usesCoverageRemaining = true;
      for (const name of (scalarOfStep(step, 'exclude') ?? '').split(/\s+/).filter(Boolean)) {
        coverageRemainingExclude.add(name);
      }
    }
    const directory = step.match(/^\s*working-directory:\s*['"]?packages\/([\w-]+)(?:['"]|\s|$)/m);
    if (!directory) continue;
    const run = runOfStep(step);
    if (JEST_RUN_RE.test(run)) packages.add(directory[1]);
  }
  return {
    packages: [...packages].sort((a, b) => a.localeCompare(b)),
    usesCoverageRemaining,
    coverageRemainingExclude: [...coverageRemainingExclude].sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * CI で実行されるパッケージの集合を返す。
 *
 * exclude は「個別ステップで実行済み」という申告にすぎない。個別ステップが消えて
 * 申告だけ残る状態を通さないよう ALL から差し引き、個別ステップの検出に委ねる。
 */
export function resolveCiPackages(parsed, coverageRemainingAll) {
  const ciPackages = new Set(parsed.packages);
  if (!parsed.usesCoverageRemaining) return ciPackages;
  const excluded = new Set(parsed.coverageRemainingExclude);
  for (const name of coverageRemainingAll) {
    if (!excluded.has(name)) ciPackages.add(name);
  }
  return ciPackages;
}

/** repo 相対テストパスの `packages/` 直下の名前を返す。 */
export function packageOfTestPath(path) {
  return path.match(/^packages\/([^/]+)\//)?.[1];
}

/** jest に収集されるが CI のどのテストステップでも実行されないパッケージを選ぶ。 */
export function selectPackagesNotRunInCi(packagesWithTests, ciPackages, allowlist = CI_RUN_ALLOWLIST) {
  const executed = new Set(ciPackages);
  const excluded = new Set(allowlist.map((entry) => entry.name));
  return [...new Set(packagesWithTests)]
    .filter((name) => !executed.has(name) && !excluded.has(name))
    .sort((a, b) => a.localeCompare(b));
}

/** 除外対象か。前方一致で判定する。 */
export function isAllowlisted(path, allowlist = ALLOWLIST) {
  return allowlist.some((entry) => path.startsWith(entry.prefix));
}

/**
 * 収集漏れを選ぶ純粋関数。
 *
 * @param {readonly string[]} actual   リポジトリ内に実在するテストファイル（repo 相対）
 * @param {readonly string[]} listed   jest が収集したテストファイル（repo 相対）
 * @param {readonly {prefix: string, reason: string}[]} allowlist 別ランナー担当分
 * @returns {string[]} 収集されておらず allowlist にも無いもの（昇順）
 */
export function selectUncollected(actual, listed, allowlist = ALLOWLIST) {
  const collected = new Set(listed);
  return actual
    .filter((path) => !collected.has(path))
    .filter((path) => !isAllowlisted(path, allowlist))
    .sort((a, b) => a.localeCompare(b));
}

/** ディレクトリを再帰的に走査してテストファイルを集める。 */
export function collectTestFiles(dir, repoRoot, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectTestFiles(join(dir, entry.name), repoRoot, acc);
      continue;
    }
    if (TEST_FILE_RE.test(entry.name)) acc.push(relative(repoRoot, join(dir, entry.name)));
  }
  return acc;
}

/** `packages/` 直下のパッケージを返す。**jest 設定の有無で絞らない。** */
export function findPackageDirs(repoRoot) {
  const packagesDir = join(repoRoot, 'packages');
  if (!existsSync(packagesDir)) return [];
  return readdirSync(packagesDir)
    .sort()
    .map((name) => join(packagesDir, name))
    .filter((dir) => statSync(dir).isDirectory());
}

/**
 * jest 設定を持つパッケージのディレクトリと設定ファイルを返す。
 *
 * 走査対象の母集合には使わない。設定を持たないパッケージのテストこそ
 * 「どの設定にも収集されない」状態そのものであり、ここで絞ると検出できなくなる。
 */
export function findJestPackages(repoRoot) {
  const found = [];
  for (const pkgDir of findPackageDirs(repoRoot)) {
    const configName = JEST_CONFIG_NAMES.find((c) => existsSync(join(pkgDir, c)));
    if (!configName) continue;
    found.push({ pkgDir, configPath: join(pkgDir, configName) });
  }
  return found;
}

/** `jest --listTests` の出力を repo 相対パスの配列へ正規化する。 */
export function parseListTestsOutput(stdout, repoRoot) {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/'))
    .map((line) => relative(repoRoot, line));
}

function listCollected(configPath, repoRoot) {
  // --listTests は収集だけを行い、テストは実行しない。
  const stdout = execFileSync('npx', ['jest', '-c', configPath, '--listTests'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
  });
  return parseListTestsOutput(stdout, repoRoot);
}

function main() {
  const repoRoot = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..');
  const packageDirs = findPackageDirs(repoRoot);
  const jestPackages = findJestPackages(repoRoot);
  if (jestPackages.length === 0) {
    console.error('[check-test-collection] jest 設定を持つパッケージが 1 つも見つからない');
    process.exit(1);
  }

  // 実在するテストは packages 全体から集める。jest 設定を持つパッケージだけを見ると、
  // 設定ごと無いパッケージのテスト（まさに収集されない状態）が対象外になって素通りする。
  const actual = packageDirs.flatMap((dir) => collectTestFiles(dir, repoRoot));

  // 収集済み集合は全設定の合算。ある設定の rootDir が別パッケージを含む構成でも取りこぼさない。
  const collected = [];
  const failures = [];
  for (const { configPath } of jestPackages) {
    try {
      collected.push(...listCollected(configPath, repoRoot));
    } catch (err) {
      // 収集自体が失敗したら「漏れ 0 件」と同じ扱いにしない（silent な緑を作らない）。
      failures.push({ configPath: relative(repoRoot, configPath), message: String(err).slice(0, 300) });
    }
  }

  const problems = selectUncollected(actual, collected);
  const workflow = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  const parsed = parseWorkflowTestPackages(workflow);
  const remaining = parsed.usesCoverageRemaining
    ? parseCoverageRemainingPackages(
        readFileSync(join(repoRoot, '.github/actions/coverage-remaining/action.yml'), 'utf8'),
      )
    : [];
  const ciPackages = resolveCiPackages(parsed, remaining);
  const packagesWithTests = collected.map(packageOfTestPath).filter(Boolean);
  const packagesNotRunInCi = selectPackagesNotRunInCi(packagesWithTests, ciPackages);

  for (const f of failures) {
    console.error(`[check-test-collection] 収集に失敗: ${f.configPath}\n  ${f.message}`);
  }
  if (problems.length > 0) {
    console.error('[check-test-collection] どの jest 設定にも収集されないテストファイル:');
    for (const path of problems) console.error(`  ${path}`);
    console.error(
      '\n収集漏れは「失敗」ではなく「実行されない」形で沈黙する。\n' +
        '当該パッケージの testMatch を直すか、別ランナーが動かすものなら\n' +
        'scripts/check-test-collection.mjs の ALLOWLIST へ理由付きで追加すること。',
    );
  }
  if (packagesNotRunInCi.length > 0) {
    console.error('[check-test-collection] jest が収集するテストを持つが CI で実行されないパッケージ:');
    for (const name of packagesNotRunInCi) console.error(`  ${name}`);
    console.error('coverage-remaining の ALL へ追加するか、ci.yml に個別テストステップを置くこと。');
  }
  if (problems.length > 0 || failures.length > 0 || packagesNotRunInCi.length > 0) process.exit(1);
  console.log(
    `[check-test-collection] OK — ${packageDirs.length} パッケージ / テスト ${actual.length} 件に収集漏れなし` +
      `（jest 設定 ${jestPackages.length} 件 / CI 実行対象 ${ciPackages.size} パッケージ）`,
  );
}

if (process.argv[1] && process.argv[1].endsWith('check-test-collection.mjs')) main();
