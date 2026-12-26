#!/usr/bin/env node
// lib:pack が作った tarball を空のプロジェクトへ入れ、公開入口がすべて使えることを確かめる。
//
// 使い方: node scripts/lib-publish/verify-tarballs.mjs [--out <dir>]
//   --out は lib:pack の出力先（既定は <repo>/.lib-publish）。
//
// 確かめること:
//   1. 全入口を Node.js の import と require で読める
//   2. 全入口の型が、moduleResolution の bundler・node16・node10 で解決する
//   3. ui-core が 1 つの版に解決される
//
// Why not: リポジトリ内の workspace へ入れて確かめない。workspace ではソース側の
// package.json が先に解決され、配布物を通らないためである。

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TSC_BIN = join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
// 型の解決方式ごとの tsconfig。node10 は exports を読まず typesVersions に頼る。
const RESOLUTIONS = {
  bundler: { module: 'ESNext', moduleResolution: 'bundler' },
  node16: { module: 'Node16', moduleResolution: 'node16' },
  node10: { module: 'CommonJS', moduleResolution: 'node10', ignoreDeprecations: '6.0' },
};

function log(message) {
  process.stdout.write(`[lib-verify] ${message}\n`);
}

function parseArgs(argv) {
  const index = argv.indexOf('--out');
  if (index >= 0 && !argv[index + 1]) throw new Error('--out には lib:pack の出力先を指定する');
  return { outDir: resolve(index >= 0 ? argv[index + 1] : join(REPO_ROOT, '.lib-publish')) };
}

function specifiersOf(libraries) {
  return libraries.flatMap((lib) => lib.entries.map((subpath) => `${lib.name}${subpath.slice(1)}`));
}

/** 検証用プロジェクトを作り、tarball を入れる。 */
function createProject(outDir, libraries) {
  const projectDir = mkdtempSync(join(tmpdir(), 'lib-verify-'));
  const dependencies = Object.fromEntries(libraries.map((lib) => [lib.name, `file:${join(outDir, 'tarballs', lib.tarball)}`]));
  writeFileSync(join(projectDir, 'package.json'), `${JSON.stringify({ name: 'lib-verify', private: true, dependencies }, null, 2)}\n`);
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: projectDir, stdio: 'inherit' });
  // vscode-common は VS Code が実行時に渡す `vscode` を import する。読み込みだけを確かめるための代役を置く。
  // 読み込み時に評価されるのはクラスの継承元（TreeItem）だけなので、クラスだけを持たせる。
  // npm install は依存に無いパッケージを消すので、インストールの後に置く。
  const vscodeDir = join(projectDir, 'node_modules', 'vscode');
  mkdirSync(vscodeDir, { recursive: true });
  writeFileSync(join(vscodeDir, 'package.json'), `${JSON.stringify({ name: 'vscode', version: '0.0.0', main: 'index.js' })}\n`);
  writeFileSync(join(vscodeDir, 'index.js'), 'exports.TreeItem = class {};\nexports.EventEmitter = class {};\n');
  return projectDir;
}

/** 全入口を import と require で読む。失敗した入口を返す。 */
function loadAllEntries(projectDir, specifiers) {
  // ブラウザ向けの入口は、読み込み時に HTMLElement と customElements を参照する。Node.js には無いので、
  // 読み込みに要る最小の代役だけを置く。描画の正しさは各パッケージの jest（jsdom）が確かめる。
  const shim = [
    'globalThis.HTMLElement ??= class {};',
    'globalThis.customElements ??= { define() {}, get() { return undefined; } };',
    'globalThis.window ??= globalThis;',
  ].join('\n');
  const list = JSON.stringify(specifiers);
  writeFileSync(
    join(projectDir, 'load.mjs'),
    `${shim}\nconst failed = [];\nfor (const s of ${list}) {\n  try { await import(s); } catch (e) { failed.push('import ' + s + ': ' + e.message.split('\\n')[0]); }\n}\nprocess.stdout.write(JSON.stringify(failed));\n`,
  );
  writeFileSync(
    join(projectDir, 'load.cjs'),
    `${shim}\nconst failed = [];\nfor (const s of ${list}) {\n  try { require(s); } catch (e) { failed.push('require ' + s + ': ' + e.message.split('\\n')[0]); }\n}\nprocess.stdout.write(JSON.stringify(failed));\n`,
  );
  return ['load.mjs', 'load.cjs'].flatMap((file) =>
    JSON.parse(execFileSync(process.execPath, [file], { cwd: projectDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })),
  );
}

/** 全入口を型として import し、解決方式ごとに tsc を通す。失敗した方式の出力を返す。 */
function checkTypes(projectDir, specifiers) {
  writeFileSync(join(projectDir, 'types.ts'), `${specifiers.map((s, i) => `import type * as m${i} from '${s}';`).join('\n')}\nexport type All = [${specifiers.map((_, i) => `typeof m${i}`).join(', ')}];\n`);
  const failures = [];
  for (const [name, options] of Object.entries(RESOLUTIONS)) {
    const tsconfig = {
      compilerOptions: { ...options, target: 'ES2022', lib: ['ES2023', 'DOM', 'DOM.Iterable'], strict: true, noEmit: true, skipLibCheck: true, types: [] },
      files: ['types.ts'],
    };
    writeFileSync(join(projectDir, `tsconfig.${name}.json`), `${JSON.stringify(tsconfig, null, 2)}\n`);
    try {
      execFileSync(process.execPath, [TSC_BIN, '-p', `tsconfig.${name}.json`], { cwd: projectDir, encoding: 'utf8' });
    } catch (error) {
      failures.push(`型（${name}）:\n${String(error.stdout ?? error.message).split('\n').slice(0, 15).join('\n')}`);
    }
  }
  return failures;
}

/** ui-core が複数の版に分かれて入っていないかを調べる。 */
function checkSingleUiCore(projectDir) {
  const tree = JSON.parse(execFileSync('npm', ['ls', '@anytime-markdown/ui-core', '--all', '--json'], { cwd: projectDir, encoding: 'utf8' }));
  const versions = new Set();
  const visit = (node) => {
    for (const [name, child] of Object.entries(node.dependencies ?? {})) {
      if (name === '@anytime-markdown/ui-core' && !child.deduped) versions.add(child.version);
      visit(child);
    }
  };
  visit(tree);
  return versions.size === 1 ? [] : [`ui-core が ${versions.size} つの版に解決された: ${[...versions].join(', ')}`];
}

function main() {
  const { outDir } = parseArgs(process.argv.slice(2));
  const libraries = JSON.parse(readFileSync(join(outDir, 'libs.json'), 'utf8'));
  const specifiers = specifiersOf(libraries);
  log(`${libraries.length} 本、入口 ${specifiers.length} 件を確かめる`);
  const projectDir = createProject(outDir, libraries);
  try {
    const failures = [...loadAllEntries(projectDir, specifiers), ...checkTypes(projectDir, specifiers), ...checkSingleUiCore(projectDir)];
    if (failures.length > 0) {
      process.stderr.write(`[lib-verify] 失敗 ${failures.length} 件:\n${failures.join('\n')}\n`);
      process.exitCode = 1;
      return;
    }
    log('全入口の import・require・型解決（bundler / node16 / node10）が通り、ui-core は 1 つの版に解決された');
  } finally {
    rmSync(projectDir, { recursive: true, force: true });
  }
}

main();
