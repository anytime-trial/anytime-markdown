// workspace パッケージを置くフォルダの一覧と、その走査。
// `packages/` はアプリ・拡張・MCP サーバーとその専用パッケージ、`libs/` は npm へ公開する共通ライブラリを置く。
// パッケージを走査するスクリプトは、片方だけを見ないよう本モジュールを通す。

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const WORKSPACE_ROOTS = ['packages', 'libs'];

/** npm へ公開するライブラリ（`libs/`）の名前の接頭辞。npm の組織名と一致させる。 */
export const PUBLISHED_SCOPE = '@anytime-trial/';
/** 公開しないパッケージ（`packages/`）の名前の接頭辞。 */
export const PRIVATE_SCOPE = '@anytime-markdown/';
const WORKSPACE_SCOPES = [PRIVATE_SCOPE, PUBLISHED_SCOPE];

/** パッケージ名が workspace パッケージのものなら、接頭辞を除いた名前（フォルダ名と同じ）を返す。 */
export function workspacePackageBaseName(packageName) {
  const scope = WORKSPACE_SCOPES.find((prefix) => packageName.startsWith(prefix));
  return scope ? packageName.slice(scope.length) : undefined;
}

/** パッケージ名が workspace パッケージのものか。 */
export function isWorkspacePackage(packageName) {
  return workspacePackageBaseName(packageName) !== undefined;
}

/** repo 相対パスが属する workspace パッケージのフォルダ名を返す（属さなければ undefined）。 */
export function workspaceNameOfPath(relPath) {
  return relPath.match(/^(?:packages|libs)\/([^/]+)\//)?.[1];
}

/** repo 相対パスが workspace パッケージの配下か。 */
export function isWorkspacePath(relPath) {
  return WORKSPACE_ROOTS.some((root) => relPath.startsWith(`${root}/`));
}

/** 全 workspace フォルダ直下のディレクトリを、名前の昇順で返す。 */
export function listWorkspaceDirs(repoRoot) {
  const found = [];
  for (const root of WORKSPACE_ROOTS) {
    const rootDir = join(repoRoot, root);
    if (!existsSync(rootDir)) continue;
    for (const name of readdirSync(rootDir)) {
      const dir = join(rootDir, name);
      if (statSync(dir).isDirectory()) found.push({ name, root, dir });
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** フォルダ名から workspace パッケージのディレクトリを引く（`package.json` が無ければ undefined）。 */
export function resolveWorkspaceDir(repoRoot, name) {
  for (const root of WORKSPACE_ROOTS) {
    const dir = join(repoRoot, root, name);
    if (existsSync(join(dir, 'package.json'))) return dir;
  }
  return undefined;
}
