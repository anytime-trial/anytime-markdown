import { existsSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';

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

/**
 * golden のうち、candidate の列挙と同じ条件（documentGlob に合い、excludeGlobs に合わない）のものを返す。
 * 片側だけを絞ると、除外した文書が「golden にだけある文書」として残る。
 */
export function selectGoldenFiles(
  goldenFiles: readonly GoldenFile[],
  documentGlob: string,
  excludeGlobs: readonly string[],
): GoldenFile[] {
  // 照合の設定は、tinyglobby が candidate の列挙で使うものに合わせる。
  const isDocument = picomatch(documentGlob, { dot: false });
  const isExcluded = excludeGlobs.length > 0 ? picomatch([...excludeGlobs], { dot: true }) : () => false;
  return goldenFiles.filter((g) => isDocument(g.relativePath) && !isExcluded(g.relativePath));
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
