// npm 公開用の package.json と README を、ソース側の package.json から導出する純粋関数。
//
// Why not: ソース側の package.json をそのまま公開しない。ソース側は `private: true` と
// TypeScript ソース参照（`./src/*.ts`）のままにして、リポジトリ内の開発でビルドを不要にし、
// 作業ツリーからの誤公開も防ぐ。公開用は入口ごとに型・ESM・CommonJS を指す形へ作り直す。

import { workspacePackageBaseName } from '../workspace-roots.mjs';

// 接頭辞を持つ依存は workspace のパッケージである。公開ライブラリの表に無ければ、公開しないパッケージへの依存になる。
const isWorkspacePackage = (name) => workspacePackageBaseName(name) !== undefined;
const REPOSITORY_URL = 'git+https://github.com/anytime-trial/anytime-markdown.git';
const HOMEPAGE = 'https://github.com/anytime-trial/anytime-markdown';
const TEST_OR_DECLARATION_RE = /(\.(test|spec)\.ts|\.d\.ts)$/;

/** 入口の値（文字列か条件付きオブジェクト）から、ソースの相対パスを得る。 */
function sourceOfTarget(subpath, target) {
  const leaf = typeof target === 'string' ? target : (target?.default ?? target?.import);
  if (typeof leaf !== 'string') throw new Error(`exports["${subpath}"] からソースを決められない`);
  // ビルド出力（./out/x.js）を公開している入口は、同じ位置のソースへ読み替える。
  const normalized = leaf.replace(/^\.\/out\/(.+)\.js$/, './src/$1.ts');
  if (!/^\.\/src\/.+\.ts$/.test(normalized)) {
    throw new Error(`exports["${subpath}"] は ./src/ 配下の .ts を指していない: ${leaf}`);
  }
  return normalized.slice(2);
}

function toEntry(subpath, source) {
  return { subpath, source, outName: source.slice('src/'.length, -'.ts'.length) };
}

/** ワイルドカードの入口を、実在するソースの数だけ展開する。`*` はフォルダをまたがない。 */
function expandWildcard(subpath, sourcePattern, srcFiles) {
  const [head, tail] = sourcePattern.split('*');
  return srcFiles
    .filter((file) => file.startsWith(head) && file.endsWith(tail) && !TEST_OR_DECLARATION_RE.test(file))
    .map((file) => ({ file, stem: file.slice(head.length, file.length - tail.length) }))
    .filter(({ stem }) => stem.length > 0 && !stem.includes('/'))
    .map(({ file, stem }) => toEntry(subpath.replace('*', stem), file));
}

/**
 * ソース側の `exports` から公開入口を導出する。
 *
 * @param {Record<string, unknown> | undefined} exportsMap ソース側 package.json の `exports`
 * @param {readonly string[]} srcFiles パッケージ相対のソース一覧（`src/...`）
 * @returns {{subpath: string, source: string, outName: string}[]} subpath の昇順
 */
export function publicEntries(exportsMap, srcFiles) {
  if (!exportsMap || typeof exportsMap !== 'object') throw new Error('exports が無いパッケージは公開できない');
  const known = new Set(srcFiles);
  const entries = [];
  for (const [subpath, target] of Object.entries(exportsMap)) {
    if (subpath.startsWith('./src')) throw new Error(`src 直参照の入口は公開しない: ${subpath}`);
    const source = sourceOfTarget(subpath, target);
    if (subpath.includes('*')) {
      entries.push(...expandWildcard(subpath, source, srcFiles));
      continue;
    }
    if (!known.has(source)) throw new Error(`exports["${subpath}"] のソースが実在しない: ${source}`);
    entries.push(toEntry(subpath, source));
  }
  return entries.sort((a, b) => a.subpath.localeCompare(b.subpath));
}

/** 公開ライブラリ同士の依存をキャレット指定にする。公開しない内部パッケージへの依存は誤りとして拒否する。 */
function publishDependencies(dependencies, libraryVersions, packageName) {
  if (!dependencies) return undefined;
  const result = {};
  for (const [name, range] of Object.entries(dependencies)) {
    if (!isWorkspacePackage(name)) {
      result[name] = range;
      continue;
    }
    const version = libraryVersions.get(name);
    if (!version) throw new Error(`${packageName} が、公開しない内部パッケージ ${name} に依存している`);
    // 下限はマイナー版までにする。パッチ版まで追従させると、依存される側のパッチ公開のたびに
    // 依存する側の package.json が変わり、内容が同じでも版を上げ直すことになる。
    const [major, minor] = version.split('.');
    result[name] = `^${major}.${minor}.0`;
  }
  return result;
}

/**
 * 公開用の package.json を組み立てる。
 *
 * @param {Record<string, any>} source ソース側の package.json
 * @param {{subpath: string, outName: string}[]} entries `publicEntries` の結果
 * @param {{directory: string, libraryVersions: ReadonlyMap<string, string>}} context
 *   `directory` はリポジトリ相対の置き場所、`libraryVersions` は公開する全ライブラリの版
 */
export function buildPublishManifest(source, entries, context) {
  const root = entries.find((entry) => entry.subpath === '.');
  if (!root) throw new Error(`${source.name} に入口 "." が無い`);
  const exportsMap = {};
  for (const { subpath, outName } of entries) {
    exportsMap[subpath] = {
      types: `./dist/types/${outName}.d.ts`,
      import: `./dist/esm/${outName}.js`,
      require: `./dist/cjs/${outName}.js`,
    };
  }
  // `moduleResolution: node`（VS Code 拡張のホスト側など）は exports を読まず、サブパスの型を
  // 見つけられない。typesVersions で入口ごとの型の位置を渡す。
  const subpathTypes = Object.fromEntries(
    entries.filter((entry) => entry.subpath !== '.').map((entry) => [entry.subpath.slice(2), [`dist/types/${entry.outName}.d.ts`]]),
  );
  const manifest = {
    name: source.name,
    version: source.version,
    description: source.description,
    license: source.license ?? 'MIT',
    repository: { type: 'git', url: REPOSITORY_URL, directory: context.directory },
    homepage: HOMEPAGE,
    main: exportsMap['.'].require,
    module: exportsMap['.'].import,
    types: exportsMap['.'].types,
    typesVersions: Object.keys(subpathTypes).length > 0 ? { '*': subpathTypes } : undefined,
    exports: exportsMap,
    files: ['dist'],
    engines: { node: '>=22' },
    dependencies: publishDependencies(source.dependencies, context.libraryVersions, source.name),
    peerDependencies: source.peerDependencies,
    peerDependenciesMeta: source.peerDependenciesMeta,
    publishConfig: { access: 'public' },
  };
  // undefined のキーを落とす（JSON.stringify は落とすが、テストと表示で差が出ないようにする）。
  return Object.fromEntries(Object.entries(manifest).filter(([, value]) => value !== undefined));
}

// 実行環境が渡すため、依存に宣言しないモジュール。`vscode` は VS Code が拡張へ渡す。
const HOST_PROVIDED = new Set(['vscode']);

/** import 指定子からパッケージ名を得る（`@scope/name/sub` は `@scope/name`）。 */
function packageNameOf(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * 配布物が外部として import するのに、公開用 package.json の依存に宣言していないパッケージを返す。
 * 宣言が漏れると、リポジトリ内では workspace のリンクで動き、導入先でだけ解決に失敗する。
 *
 * @param {readonly string[]} specifiers 配布物に残った外部 import の指定子
 * @param {{dependencies?: object, peerDependencies?: object}} manifest 公開用 package.json
 * @param {readonly string[]} builtinModules Node.js の組み込みモジュール名
 */
export function undeclaredImports(specifiers, manifest, builtinModules) {
  const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]);
  const builtins = new Set(builtinModules);
  const missing = specifiers
    .filter((specifier) => !specifier.startsWith('node:'))
    .map(packageNameOf)
    .filter((name) => !builtins.has(name) && !HOST_PROVIDED.has(name) && !declared.has(name));
  return [...new Set(missing)].sort((a, b) => a.localeCompare(b));
}

function jsonTypeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    const members = [...new Set(value.map(jsonTypeOf))];
    if (members.length === 0) return 'unknown[]';
    return members.length === 1 ? `${members[0]}[]` : `(${members.join(' | ')})[]`;
  }
  if (typeof value === 'object') {
    const fields = Object.entries(value).map(([key, child]) => `${JSON.stringify(key)}: ${jsonTypeOf(child)}`);
    return fields.length === 0 ? '{}' : `{ ${fields.join('; ')} }`;
  }
  return typeof value;
}

/**
 * JSON の値と同じ形を表す型定義（`x.json.d.ts` の中身）を作る。
 *
 * tsc の型定義は `import ja from './ja.json'` を残すが、JSON 自体は出力しない。JSON を並べて
 * 置いても、導入先が `resolveJsonModule` を有効にしていなければ解決できない。`ja.json.d.ts` は
 * どの設定でも解決される。
 */
export function jsonDeclaration(value) {
  return `declare const value: ${jsonTypeOf(value)};\nexport default value;\n`;
}

/**
 * 出力先が、消してはならないフォルダと重なる理由を返す（重ならなければ undefined）。
 * 出力先の下は作り直すたびに削除するため、ソースを含む場所を指定させない。
 *
 * @param {string} outDir 出力先の絶対パス
 * @param {string} repoRoot リポジトリルートの絶対パス
 * @param {readonly string[]} protectedDirs 保護するフォルダの絶対パス
 */
export function outDirConflict(outDir, repoRoot, protectedDirs) {
  const within = (child, parent) => child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);
  if (outDir === repoRoot) return '出力先がリポジトリのルートである';
  if (within(repoRoot, outDir)) return '出力先がリポジトリを含む';
  const hit = protectedDirs.find((dir) => within(outDir, dir) || within(dir, outDir));
  return hit ? `出力先が ${hit} と重なる` : undefined;
}

/** 公開用の README（導入方法と公開入口の一覧）を作る。 */
export function renderReadme(manifest) {
  const specifiers = Object.keys(manifest.exports).map((subpath) => `- \`${manifest.name}${subpath.slice(1)}\``);
  return [
    `# ${manifest.name}`,
    '',
    manifest.description ?? '',
    '',
    '## Install',
    '',
    '```bash',
    `npm install ${manifest.name}`,
    '```',
    '',
    'ES Modules, CommonJS, and TypeScript declarations are included.',
    '',
    '## Entry points',
    '',
    ...specifiers,
    '',
    '## Source',
    '',
    `${manifest.homepage}/tree/master/${manifest.repository.directory}`,
    '',
    '## License',
    '',
    manifest.license,
    '',
  ].join('\n');
}
