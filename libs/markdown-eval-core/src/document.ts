import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join, posix, sep } from 'node:path';

import picomatch from 'picomatch';
import { glob } from 'tinyglobby';

import type { GoldenFile } from './types';

const MATCH_OPTIONS = { dot: false, posix: true } as const;

/** 末尾の / を落とし、`./` や重複した / を除く。 */
function normalizePattern(pattern: string): string {
  return posix.normalize(pattern.endsWith('/') ? pattern.slice(0, -1) : pattern);
}

/**
 * 照合に使えるパターンか。空、否定（`!x`。extglob の `!(x)` は否定ではない）、絶対パス、`..` の要素を含むものは使わない。
 * 否定は「それ以外のすべて」に合い、除外に使うとほぼ全文書を除く。`..` と絶対パスは、フォルダの外を指す書き方である。
 */
function isUsablePattern(pattern: string): boolean {
  if (pattern === '' || (pattern.startsWith('!') && pattern[1] !== '(')) return false;
  return isInsideRelativePath(pattern);
}

/** フォルダの中を指す相対パスか（絶対パスでなく、`..` の要素を含まない）。 */
function isInsideRelativePath(relativePath: string): boolean {
  return !isAbsolute(relativePath) && !relativePath.split('/').includes('..');
}

/** 相対パス自身と、その祖先フォルダを返す（`a/b/c.md` なら `a`、`a/b`、`a/b/c.md`）。 */
function selfAndAncestors(relativePath: string): string[] {
  const parts = relativePath.split('/');
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

/**
 * 相対パスが評価の対象かを判定する関数を作る。
 * 対象は、フォルダの中を指し、documentGlob に合い、自身と祖先フォルダのどれも excludeGlobs に合わないパスである。
 *
 * golden と candidate の両方を、この 1 つの判定で絞る。片側を別の実装で絞ると、パターンの
 * 解釈の差で、同じ文書が片側にだけ残る。
 *
 * documentGlob が使えないパターン（isUsablePattern）なら、どのパスも対象にならないので undefined を返す。
 * 使えない除外パターンは無視する。
 */
function createDocumentMatcher(
  documentGlob: string,
  excludeGlobs: readonly string[],
): ((relativePath: string) => boolean) | undefined {
  if (!isUsablePattern(documentGlob)) return undefined;
  const isDocument = picomatch(normalizePattern(documentGlob), MATCH_OPTIONS);
  const excludes = excludeGlobs.filter(isUsablePattern).map(normalizePattern);
  const isExcluded = excludes.length > 0 ? picomatch(excludes, MATCH_OPTIONS) : () => false;
  return (relativePath) =>
    isInsideRelativePath(relativePath) &&
    isDocument(relativePath) &&
    !selfAndAncestors(relativePath).some((path) => isExcluded(path));
}

/**
 * rootDir 配下のファイルのうち、評価の対象になるものを列挙する。
 * 戻り値は rootDir からの POSIX 相対パス。
 */
export async function listDocuments(
  rootDir: string,
  documentGlob: string,
  excludeGlobs: readonly string[],
): Promise<string[]> {
  const isTarget = createDocumentMatcher(documentGlob, excludeGlobs);
  if (!isTarget || !existsSync(rootDir)) return [];

  // tinyglobby には固定のパターンだけを渡し、rootDir 配下の走査にだけ使う。
  // 利用者のパターンを渡すと、`..` を含むパターンで rootDir の外まで列挙する。
  const entries = await glob('**/*', {
    cwd: rootDir,
    onlyFiles: true,
    dot: true,
    absolute: false,
    expandDirectories: false,
    // リンクは辿らない。rootDir の外にあるファイルを、評価の対象として読まないためである。
    followSymbolicLinks: false,
  });
  return entries.filter(isTarget);
}

/** golden のうち、評価の対象になるもの（listDocuments と同じ条件に合うもの）を返す。 */
export function selectGoldenFiles(
  goldenFiles: readonly GoldenFile[],
  documentGlob: string,
  excludeGlobs: readonly string[],
): GoldenFile[] {
  const isTarget = createDocumentMatcher(documentGlob, excludeGlobs);
  return isTarget ? goldenFiles.filter((g) => isTarget(g.relativePath)) : [];
}

/**
 * rootDir からの相対パスを実パスへ解決する。実パスが rootDir の外なら undefined を返す。
 * ファイルが無いなど、解決できないときは例外を投げる。
 */
export function resolveInside(rootDir: string, relativePath: string): string | undefined {
  const root = realpathSync(rootDir);
  const real = realpathSync(join(root, relativePath));
  return real.startsWith(root.endsWith(sep) ? root : root + sep) ? real : undefined;
}

export interface MatchedPair {
  /** candidate からの相対パス (golden と一致) */
  relativePath: string;
  /** golden 側 (content 付き) */
  golden: GoldenFile;
  /** candidate 側相対パス (ファイル本文は orchestrator で読み込む) */
  candidateRelativePath: string;
}

export interface PairResult {
  matched: MatchedPair[];
  /** golden にのみ存在するファイルのパス */
  unmatchedReference: string[];
  /** candidate にのみ存在するファイルのパス */
  unmatchedCandidate: string[];
}

/**
 * golden と candidate を相対パスでペアリングする。
 * 双方に存在 → matched、片側のみ → unmatched に振り分け。
 */
export function pairDocuments(
  goldenFiles: readonly GoldenFile[],
  candidateRelativePaths: readonly string[],
): PairResult {
  const goldenMap = new Map<string, GoldenFile>();
  for (const g of goldenFiles) {
    goldenMap.set(g.relativePath, g);
  }
  const candidateSet = new Set(candidateRelativePaths);

  const matched: MatchedPair[] = [];
  const unmatchedReference: string[] = [];

  for (const g of goldenFiles) {
    if (candidateSet.has(g.relativePath)) {
      matched.push({
        relativePath: g.relativePath,
        golden: g,
        candidateRelativePath: g.relativePath,
      });
    } else {
      unmatchedReference.push(g.relativePath);
    }
  }

  const unmatchedCandidate: string[] = [];
  for (const c of candidateRelativePaths) {
    if (!goldenMap.has(c)) unmatchedCandidate.push(c);
  }

  return {
    matched,
    unmatchedReference: unmatchedReference.toSorted((a, b) => a.localeCompare(b)),
    unmatchedCandidate: unmatchedCandidate.toSorted((a, b) => a.localeCompare(b)),
  };
}
