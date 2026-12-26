// 実行環境が渡すモジュール（`vscode`）を読み込まないと決めた公開入口と、その検査。
//
// Why: `vscode` は VS Code が拡張へ渡すモジュールで、VS Code の外の Node.js には無い。
// uninstall スクリプトのように VS Code の外で動くコードが使う入口は、読み込むファイルのどれも
// `vscode` を参照してはならない。ES Modules の配布物は chunk に分かれるので、入口のファイルだけで
// なく、そこからたどれる全ファイルを調べる。

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

import ts from 'typescript';

/** 実行環境のモジュールを読み込まないと決めた入口。パッケージ名 → 入口の subpath。 */
export const HOST_FREE_ENTRIES = {
  '@anytime-trial/vscode-common': ['./atomic-write'],
};

/** 実行環境が渡すモジュールの名前。`vscode` は VS Code が拡張へ渡す。依存にも宣言しない。 */
export const HOST_MODULES = ['vscode'];

// 読み込みに使う関数の名前。`__require` は、esbuild が ES Modules の出力で `require` を置き換えた名前である。
const REQUIRE_NAMES = new Set(['require', '__require']);

/** import 指定子からパッケージ名を得る（`@scope/name/sub` は `@scope/name`）。 */
export function packageNameOf(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** 式が、読み込みに使う関数か（`require`・`__require`・`module.require` のような `x.require`）。 */
function isRequireFunction(expression) {
  if (ts.isIdentifier(expression)) return REQUIRE_NAMES.has(expression.text);
  return ts.isPropertyAccessExpression(expression) && REQUIRE_NAMES.has(expression.name.text);
}

/** 呼び出しが、モジュールを読み込むか解決するものか（`import()`・`require()`・`require.resolve()`）。 */
function isModuleCall(callee) {
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (isRequireFunction(callee)) return true;
  return ts.isPropertyAccessExpression(callee) && callee.name.text === 'resolve' && isRequireFunction(callee.expression);
}

/**
 * JavaScript のソースが読み込むモジュールの指定子を、書かれた順に返す。
 *
 * Why not: 正規表現で拾わない。引数の前のコメント（`import(/* ... *\/ "x")`）を見逃し、文字列やコメントの
 * 中の `require("x")` を参照と読み違えるためである。構文木から、import 文・export 文と、
 * `import()`・`require()`・`require.resolve()` の呼び出しを集める。
 *
 * 拾えないもの: `createRequire` で作った別名の関数での読み込みと、指定子が文字列リテラルでない呼び出し。
 */
export function moduleSpecifiers(source) {
  const sourceFile = ts.createSourceFile('module.js', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const found = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && isModuleCall(node.expression) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/**
 * 導入したパッケージのフォルダから、パッケージ相対のパスで中身を返す関数を作る。
 * 通常ファイルでなければ undefined を返す。フォルダを「ある」と答えると、`require("./c")` を
 * `c/index.js` へ解決する前にフォルダを読もうとして失敗する。
 */
export function packageFileReader(pkgDir) {
  return (path) => {
    const absolute = join(pkgDir, path);
    return statSync(absolute, { throwIfNoEntry: false })?.isFile() ? readFileSync(absolute, 'utf8') : undefined;
  };
}

/** フォルダの `package.json` が `main` を持てば、その指す先を返す。 */
function mainOfDirectory(dir, readFile) {
  const manifest = readFile(`${dir}/package.json`);
  if (manifest === undefined) return undefined;
  const main = JSON.parse(manifest).main;
  return typeof main === 'string' ? posix.join(dir, main) : undefined;
}

/**
 * 相対の指定子を、実在するファイルのパスへ解決する。CommonJS は拡張子を省け、フォルダを指せる。
 * フォルダは、`package.json` の `main`、`index.js` の順に調べる（Node.js の解決順）。
 */
function resolveRelative(fromFile, specifier, readFile) {
  const base = posix.join(posix.dirname(fromFile), specifier);
  const main = mainOfDirectory(base, readFile);
  const candidates = [base, `${base}.js`, `${base}.json`, ...(main ? [main, `${main}.js`, `${main}/index.js`] : []), `${base}/index.js`];
  return candidates.find((candidate) => readFile(candidate) !== undefined);
}

/**
 * 入口のファイルからたどれる配布物のうち、実行環境のモジュールを参照するものを返す。
 * 関数の中の動的 import も数える。バンドラは、実行されない参照も解決しようとするためである。
 *
 * @param {string} entryFile パッケージ相対の入口のファイル（`dist/esm/x.js`）
 * @param {(path: string) => string | undefined} readFile パッケージ相対のパスから中身を返す。無ければ undefined
 * @param {readonly string[]} hostModules 実行環境が渡すモジュールの名前
 * @returns {{file: string, module: string}[]} ファイル名の昇順
 */
export function hostModuleReferences(entryFile, readFile, hostModules) {
  if (readFile(entryFile) === undefined) throw new Error(`入口のファイルが無い: ${entryFile}`);
  const hosts = new Set(hostModules);
  const seen = new Set();
  const found = [];
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    // JSON は、ほかのファイルを読み込まない。
    if (file.endsWith('.json')) continue;
    for (const specifier of moduleSpecifiers(readFile(file))) {
      if (specifier.startsWith('.')) {
        const target = resolveRelative(file, specifier, readFile);
        if (!target) throw new Error(`${file} が読み込む ${specifier} が無い`);
        queue.push(target);
      } else if (hosts.has(packageNameOf(specifier)) && !found.some((hit) => hit.file === file)) {
        found.push({ file, module: packageNameOf(specifier) });
      }
    }
  }
  return found.sort((a, b) => a.file.localeCompare(b.file));
}
