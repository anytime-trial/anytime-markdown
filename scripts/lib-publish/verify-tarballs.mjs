#!/usr/bin/env node
// lib:pack が作った tarball を空のプロジェクトへ入れ、公開入口がすべて使えることを確かめる。
//
// 使い方: node scripts/lib-publish/verify-tarballs.mjs [--out <dir>]
//   --out は lib:pack の出力先（既定は <repo>/.lib-publish）。
//
// 確かめること:
//   1. tarball が、lib:pack の記録した内容と同じである
//   2. 全入口を Node.js の import と require で読める
//   3. 全入口の型が、moduleResolution の bundler・node16・node10 で解決する。配布した型定義の中の
//      import も解決する（skipLibCheck を切って確かめる）
//   4. ui-core が 1 つの版に解決される
//   5. `vscode` を読み込まないと決めた入口（host-free.mjs）が、`vscode` の無い Node.js で読め、
//      たどれる配布物のどれも `vscode` を参照しない
// 全部通ったら <out>/verified.json を書く。lib:publish は、これが無いと公開しない。
//
// Why not: リポジトリ内の workspace へ入れて確かめない。workspace ではソース側の
// package.json が先に解決され、配布物を通らないためである。

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PUBLISHED_SCOPE } from '../workspace-roots.mjs';
import { HOST_FREE_ENTRIES, HOST_MODULES, hostModuleReferences } from './host-free.mjs';
import { mismatchedTarballs, parseCliArgs, readLibsJson, REPO_ROOT, sha256OfFile } from './state.mjs';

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

/** リポジトリに入っている版を返す。検証用プロジェクトへ同じ版の型定義を入れるために使う。 */
function installedVersion(name) {
  return JSON.parse(readFileSync(join(REPO_ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
}

function specifiersOf(libraries) {
  return libraries.flatMap((lib) => lib.entries.map((subpath) => `${lib.name}${subpath.slice(1)}`));
}

/** 検証用プロジェクトを作り、tarball を入れる。 */
function createProject(outDir, libraries) {
  const projectDir = mkdtempSync(join(tmpdir(), 'lib-verify-'));
  const dependencies = Object.fromEntries(libraries.map((lib) => [lib.name, `file:${join(outDir, 'tarballs', lib.tarball)}`]));
  // @types/node と @types/vscode は、実行環境が渡す型である。各ライブラリは任意の peerDependencies として
  // 宣言するだけなので、導入先の役として検証用プロジェクトが入れる。
  const devDependencies = Object.fromEntries(['@types/node', '@types/vscode'].map((name) => [name, installedVersion(name)]));
  writeFileSync(join(projectDir, 'package.json'), `${JSON.stringify({ name: 'lib-verify', private: true, dependencies, devDependencies }, null, 2)}\n`);
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: projectDir, stdio: 'inherit' });
  return projectDir;
}

/**
 * `vscode` を読み込まないと決めた入口を確かめる。失敗を返す。`vscode` の代役を置く前に呼ぶ。
 *
 * 配布物の走査と、実際の読み込みの両方を行う。走査だけでは、読み込み時に落ちる別の原因を見逃す。
 * 読み込みだけでは、関数の中に残った参照（バンドラが解決しようとする）を見逃す。
 */
function checkHostFreeEntries(projectDir, libraries) {
  const failures = [];
  for (const [name, subpaths] of Object.entries(HOST_FREE_ENTRIES)) {
    const lib = libraries.find((candidate) => candidate.name === name);
    const pkgDir = join(projectDir, 'node_modules', name);
    const readFile = (path) => (existsSync(join(pkgDir, path)) ? readFileSync(join(pkgDir, path), 'utf8') : undefined);
    for (const subpath of subpaths) {
      const specifier = `${name}${subpath.slice(1)}`;
      if (!lib?.entries.includes(subpath)) {
        failures.push(`${specifier}: ${HOST_MODULES.join('・')} を読み込まないと決めた入口が、配布物に無い`);
        continue;
      }
      const target = JSON.parse(readFile('package.json')).exports[subpath];
      for (const file of [target.import, target.require]) {
        const hits = hostModuleReferences(file.slice(2), readFile, HOST_MODULES);
        failures.push(...hits.map((hit) => `${specifier}: ${file} からたどれる ${hit.file} が ${hit.module} を参照している`));
      }
      for (const [kind, code] of [['import', `await import(${JSON.stringify(specifier)})`], ['require', `require(${JSON.stringify(specifier)})`]]) {
        try {
          execFileSync(process.execPath, ['--input-type=module', '-e', `import { createRequire } from 'node:module'; const require = createRequire(process.cwd() + '/'); ${code};`], { cwd: projectDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (error) {
          failures.push(`${specifier}: ${HOST_MODULES.join('・')} の無い Node.js で ${kind} できない: ${String(error.stderr ?? error.message).split('\n').find((line) => /Error/.test(line)) ?? ''}`);
        }
      }
    }
  }
  return failures;
}

/**
 * vscode-common は VS Code が実行時に渡す `vscode` を import する。読み込みだけを確かめるための代役を置く。
 * 読み込み時に評価されるのはクラスの継承元（TreeItem）だけなので、クラスだけを持たせる。
 * npm install は依存に無いパッケージを消すので、インストールの後に置く。
 */
function placeVscodeStandIn(projectDir) {
  const vscodeDir = join(projectDir, 'node_modules', 'vscode');
  mkdirSync(vscodeDir, { recursive: true });
  writeFileSync(join(vscodeDir, 'package.json'), `${JSON.stringify({ name: 'vscode', version: '0.0.0', main: 'index.js' })}\n`);
  writeFileSync(join(vscodeDir, 'index.js'), 'exports.TreeItem = class {};\nexports.EventEmitter = class {};\n');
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

/**
 * 全入口を型として import し、解決方式ごとに tsc を通す。失敗した方式の出力を返す。
 *
 * skipLibCheck は切る。入れたままだと、配布した型定義の中の解決できない import（同梱し忘れた JSON、
 * 宣言していない型の依存）が報告されず、型が any に落ちたまま「通った」ことになる。
 * 第三者の型定義どうしの不整合で落ちないよう、失敗とするのは自分たちの配布物と検証用ファイルの診断だけにする。
 */
function checkTypes(projectDir, specifiers) {
  writeFileSync(join(projectDir, 'types.ts'), `${specifiers.map((s, i) => `import type * as m${i} from '${s}';`).join('\n')}\nexport type All = [${specifiers.map((_, i) => `typeof m${i}`).join(', ')}];\n`);
  const failures = [];
  for (const [name, options] of Object.entries(RESOLUTIONS)) {
    const tsconfig = {
      compilerOptions: { ...options, target: 'ES2022', lib: ['ES2023', 'DOM', 'DOM.Iterable'], strict: true, noEmit: true, skipLibCheck: false, types: ['node'] },
      files: ['types.ts'],
    };
    writeFileSync(join(projectDir, `tsconfig.${name}.json`), `${JSON.stringify(tsconfig, null, 2)}\n`);
    try {
      execFileSync(process.execPath, [TSC_BIN, '-p', `tsconfig.${name}.json`], { cwd: projectDir, encoding: 'utf8' });
    } catch (error) {
      const own = String(error.stdout ?? error.message)
        .split('\n')
        .filter((line) => line.includes(`node_modules/${PUBLISHED_SCOPE}`) || line.startsWith('types.ts'));
      // 診断を読めなかった場合（tsc 自体の失敗）も、通ったことにしない。
      if (own.length > 0 || !error.stdout) failures.push(`型（${name}）:\n${(own.length > 0 ? own : [error.message]).slice(0, 15).join('\n')}`);
    }
  }
  return failures;
}

/** ui-core が複数の版に分かれて入っていないかを調べる。 */
function checkSingleUiCore(projectDir) {
  const tree = JSON.parse(execFileSync('npm', ['ls', '@anytime-trial/ui-core', '--all', '--json'], { cwd: projectDir, encoding: 'utf8' }));
  const versions = new Set();
  const visit = (node) => {
    for (const [name, child] of Object.entries(node.dependencies ?? {})) {
      if (name === '@anytime-trial/ui-core' && !child.deduped) versions.add(child.version);
      visit(child);
    }
  };
  visit(tree);
  return versions.size === 1 ? [] : [`ui-core が ${versions.size} つの版に解決された: ${[...versions].join(', ')}`];
}

function main() {
  const { outDir } = parseCliArgs(process.argv.slice(2));
  const verifiedPath = join(outDir, 'verified.json');
  // 前回の印を先に消す。今回の検証が落ちたとき、古い印で公開できないようにする。
  rmSync(verifiedPath, { force: true });
  const { libraries } = readLibsJson(outDir);
  const mismatched = mismatchedTarballs(outDir, libraries);
  if (mismatched.length > 0) throw new Error(`tarball が lib:pack の記録と違う: ${mismatched.join(', ')}`);
  const specifiers = specifiersOf(libraries);
  log(`${libraries.length} 本、入口 ${specifiers.length} 件を確かめる`);
  const projectDir = createProject(outDir, libraries);
  try {
    // 代役を置く前に確かめる。置いた後では、`vscode` を読み込む入口も通ってしまう。
    const hostFreeFailures = checkHostFreeEntries(projectDir, libraries);
    placeVscodeStandIn(projectDir);
    const failures = [...hostFreeFailures, ...loadAllEntries(projectDir, specifiers), ...checkTypes(projectDir, specifiers), ...checkSingleUiCore(projectDir)];
    if (failures.length > 0) {
      process.stderr.write(`[lib-verify] 失敗 ${failures.length} 件:\n${failures.join('\n')}\n`);
      process.exitCode = 1;
      return;
    }
    writeFileSync(verifiedPath, `${JSON.stringify({ libsSha256: sha256OfFile(join(outDir, 'libs.json')) }, null, 2)}\n`);
    log('全入口の import・require・型解決（bundler / node16 / node10）が通り、ui-core は 1 つの版に解決された');
    log(`${HOST_MODULES.join('・')} を読み込まない入口: ${Object.entries(HOST_FREE_ENTRIES).flatMap(([name, subpaths]) => subpaths.map((subpath) => `${name}${subpath.slice(1)}`)).join(', ')}`);
  } finally {
    rmSync(projectDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  process.stderr.write(`[lib-verify] 失敗: ${error.message}\n`);
  process.exitCode = 1;
}
