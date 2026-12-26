import { readFileSync } from 'node:fs';

import { listDocuments, pairDocuments, resolveInside, selectGoldenFiles } from './document';
import { truncate } from './excerpt';
import { scoreHeuristic } from './heuristic';
import type { DocumentPair, EvaluateReverseSpecInput, EvaluateReverseSpecOutput, UnreadableDocument } from './types';

const DEFAULT_DOCUMENT_GLOB = '**/*.ja.md';
const DEFAULT_EXCLUDE_GLOBS: readonly string[] = ['_eval/**'];
const DEFAULT_MAX_EXCERPT_CHARS = 15000;

type ReadResult = { ok: true; content: string } | { ok: false; reason: string };

/** candidate の本文を読む。実パスが candidateDir の外にあるファイルは読まない。 */
function readCandidate(candidateDir: string, relativePath: string): ReadResult {
  try {
    const realPath = resolveInside(candidateDir, relativePath);
    if (realPath === undefined) return { ok: false, reason: 'resolves outside candidateDir' };
    return { ok: true, content: readFileSync(realPath, 'utf8') };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * markdown-eval-core のエントリポイント。
 * golden 側ファイル (content 付き) と candidate ディレクトリを受け取り、
 * 章ペアリング + heuristic 採点 + excerpt 切り出しを行う。
 *
 * LLM 推論は呼び出し側 (Claude セッション本体) で行う想定のため、
 * このモジュールは純粋に I/O + 文字列処理のみ。
 */
export async function evaluateReverseSpec(
  input: EvaluateReverseSpecInput,
): Promise<EvaluateReverseSpecOutput> {
  const documentGlob = input.documentGlob ?? DEFAULT_DOCUMENT_GLOB;
  const excludeGlobs = input.excludeGlobs ?? DEFAULT_EXCLUDE_GLOBS;
  const maxExcerptChars = input.maxExcerptChars ?? DEFAULT_MAX_EXCERPT_CHARS;

  const candidatePaths = await listDocuments(input.candidateDir, documentGlob, excludeGlobs);
  const goldenFiles = selectGoldenFiles(input.goldenFiles, documentGlob, excludeGlobs);
  const { matched, unmatchedReference, unmatchedCandidate } = pairDocuments(goldenFiles, candidatePaths);

  const pairs: DocumentPair[] = [];
  const unreadable: UnreadableDocument[] = [];
  for (const m of matched) {
    const read = readCandidate(input.candidateDir, m.candidateRelativePath);
    if (!read.ok) {
      // 列挙の後にファイルが消えた場合などに起きる。評価から漏れた章を、呼び出し側が戻り値で特定できるようにする。
      unreadable.push({ file: m.relativePath, reason: read.reason });
      continue;
    }
    const candidateContent = read.content;

    const heuristic = scoreHeuristic(m.golden.content, candidateContent);
    const goldenExcerpt = truncate(m.golden.content, maxExcerptChars);
    const candidateExcerpt = truncate(candidateContent, maxExcerptChars);

    pairs.push({
      file: m.relativePath,
      heuristic,
      golden_excerpt: goldenExcerpt.content,
      candidate_excerpt: candidateExcerpt.content,
      truncated: {
        golden: goldenExcerpt.truncated,
        candidate: candidateExcerpt.truncated,
      },
    });
  }

  return {
    pairs,
    unreadable,
    unmatched: {
      reference: unmatchedReference,
      candidate: unmatchedCandidate,
    },
    meta: {
      golden_count: goldenFiles.length,
      candidate_count: candidatePaths.length,
      document_glob: documentGlob,
      exclude_globs: excludeGlobs,
      max_excerpt_chars: maxExcerptChars,
    },
  };
}
