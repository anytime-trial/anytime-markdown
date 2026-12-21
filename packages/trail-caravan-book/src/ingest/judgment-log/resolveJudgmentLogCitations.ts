import type { ApprovalCitation } from './types';

/**
 * 判断ログの引用を、caravan_doctrine_judgments.citations_json の形（mcp-trail の ResolvedCitation と同じ
 * `{ docPath, section, quote, resolved, reason, approval }`）へ解決する純粋関数。
 *
 * 判定は mcp-trail `doctrine/resolveCitations.ts`（DCT-3・DCT-9）と同じにする。読み手（get_doctrine_agreement の
 * 引用解決率・canon 接地率）は同じ列を読むので、書き手で判定が食い違うと指標が経路で変わる。
 * mcp-trail は trail-caravan-book に依存するので、T4 で mcp-trail 側をこちらへ寄せられる。
 *
 * 解決は取り込んだ時点の作業ツリーで行う（判断の時点ではない）。規範文書が後で書き換わると、
 * log.md を読み直したときに結果が変わり得る。
 */
export type CitationFailureReason = 'ok' | 'file_not_found' | 'quote_not_found';
export type CitationApproval = 'canon' | 'draft' | 'canon_by_document' | 'unknown';

export interface ResolvedJudgmentLogCitation {
  readonly docPath: string;
  readonly section: string;
  readonly quote: string;
  readonly resolved: boolean;
  readonly reason: CitationFailureReason;
  readonly approval: CitationApproval;
}

const DOCTRINE_PATH_SEGMENT = '/92.doctrine/';

function normalizeWhitespace(text: string): string {
  return text.replace(/[\s　]+/g, ' ').trim();
}

function isCodifiedNorm(docPath: string): boolean {
  const basename = docPath.slice(docPath.lastIndexOf('/') + 1);
  return (
    basename === 'CLAUDE.md' ||
    basename === 'AGENTS.md' ||
    basename === 'SKILL.md' ||
    docPath.includes('/.claude/rules/')
  );
}

/** 引用が属する条項ブロック（`### ` から次の見出しまで）の `- 承認:` 行を読む。無ければ draft（fail-closed）。 */
function resolveClauseApproval(body: string, normalizedQuote: string): CitationApproval {
  const blocks: string[][] = [];
  let current: string[] | null = null;
  for (const line of body.split('\n')) {
    if (line.startsWith('### ')) {
      current = [line];
      blocks.push(current);
    } else if (line.startsWith('## ')) {
      current = null;
    } else if (current !== null) {
      current.push(line);
    }
  }
  const block = blocks.find((b) => normalizeWhitespace(b.join('\n')).includes(normalizedQuote));
  if (block === undefined) return 'draft';
  const approvalLine = block.find((line) => /^\s*-\s*承認:/.test(line));
  return approvalLine !== undefined && /承認:\s*canon\b/.test(approvalLine) ? 'canon' : 'draft';
}

function resolveApproval(docPath: string, body: string, normalizedQuote: string): CitationApproval {
  if (isCodifiedNorm(docPath)) return 'canon_by_document';
  if (docPath.includes(DOCTRINE_PATH_SEGMENT)) return resolveClauseApproval(body, normalizedQuote);
  return 'unknown';
}

/** @param reader 文書の本文。読めなければ null */
export function resolveJudgmentLogCitations(
  citations: readonly ApprovalCitation[],
  reader: (path: string) => string | null,
): ResolvedJudgmentLogCitation[] {
  return citations.map((c) => {
    const base = { docPath: c.path, section: c.section, quote: c.quote };
    const body = reader(c.path);
    if (body === null) return { ...base, resolved: false, reason: 'file_not_found', approval: 'unknown' };
    const quote = normalizeWhitespace(c.quote);
    if (quote === '' || !normalizeWhitespace(body).includes(quote)) {
      return { ...base, resolved: false, reason: 'quote_not_found', approval: 'unknown' };
    }
    return { ...base, resolved: true, reason: 'ok', approval: resolveApproval(c.path, body, quote) };
  });
}
