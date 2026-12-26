import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join, posix, sep } from 'node:path';

import picomatch from 'picomatch';
import { glob } from 'tinyglobby';

import type { GoldenFile } from './types';

/**
 * tinyglobby で candidate ディレクトリ配下のファイルを列挙する。
 * 戻り値は candidateDir からの POSIX 相対パス。
 */
export async function listDocuments(
  rootDir: string,
  documentGlob: string,
  excludeGlobs: readonly string[],
): Promise<string[]> {
  if (!existsSync(rootDir)) return [];

  const entries = await glob(documentGlob, {
    cwd: rootDir,
    onlyFiles: true,
    dot: false,
    ignore: [...excludeGlobs],
    // POSIX 区切りで返す。Windows パスでも比較を安定化させるため
    absolute: false,
    expandDirectories: false,
    // リンクは辿らない。rootDir の外にあるファイルを、評価の対象として読まないためである。
    followSymbolicLinks: false,
  });
  return entries;
}

// tinyglobby が candidate の列挙で picomatch へ渡す設定と同じにする。
const MATCH_OPTIONS = { dot: false, posix: true } as const;

/** tinyglobby と同じ前処理（末尾の / を落とし、パスを正規化する）をパターンに掛ける。 */
function normalizePattern(pattern: string): string {
  return posix.normalize(pattern.endsWith('/') ? pattern.slice(0, -1) : pattern);
}

/** tinyglobby は否定のパターン（`!x`）を別の意味に読む。extglob の `!(x)` は否定ではない。 */
function isNegated(pattern: string): boolean {
  return pattern.startsWith('!') && pattern[1] !== '(';
}

/**
 * documentGlob が candidateDir の中だけを指すことを確かめる。違えば例外を投げる。
 * 絶対パスと `..` は candidateDir の外を列挙でき、否定は列挙の対象を持たない。
 */
export function assertDocumentGlob(documentGlob: string): void {
  const escapesRoot = isAbsolute(documentGlob) || normalizePattern(documentGlob).split('/').includes('..');
  if (escapesRoot || isNegated(documentGlob)) {
    throw new Error(`documentGlob must be a relative, non-negated pattern inside candidateDir: ${documentGlob}`);
  }
}

/** 相対パス自身と、その祖先フォルダを返す（`a/b/c.md` なら `a`、`a/b`、`a/b/c.md`）。 */
function selfAndAncestors(relativePath: string): string[] {
  const parts = relativePath.split('/');
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

/**
 * golden のうち、candidate の列挙と同じ条件（documentGlob に合い、excludeGlobs に合わない）のものを返す。
 * 片側だけを絞ると、除外した文書が「golden にだけある文書」として残る。
 *
 * tinyglobby は除外に合ったフォルダの配下を丸ごと飛ばすので、祖先フォルダも除外と照合する。
 * 空のパターンと否定の除外は、tinyglobby と同じく無視する。
 */
export function selectGoldenFiles(
  goldenFiles: readonly GoldenFile[],
  documentGlob: string,
  excludeGlobs: readonly string[],
): GoldenFile[] {
  if (documentGlob === '') return [];
  const isDocument = picomatch(normalizePattern(documentGlob), MATCH_OPTIONS);
  const excludes = excludeGlobs.filter((pattern) => pattern !== '' && !isNegated(pattern)).map(normalizePattern);
  const isExcluded = excludes.length > 0 ? picomatch(excludes, MATCH_OPTIONS) : () => false;
  return goldenFiles.filter(
    (g) => isDocument(g.relativePath) && !selfAndAncestors(g.relativePath).some((path) => isExcluded(path)),
  );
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
