/**
 * 受け入れ確認の規範一覧（mcp-trail 提案 K6 / FR-41・AC-15）。
 *
 * 条項はパスの適用範囲を持たないため、対象ファイルで絞らず `<docsRoot>/spec/92.doctrine/*.ja.md`
 * の全条項を返す（判定 #136）。全文検索での絞り込みは、取りこぼしを申告できないため採らない。
 * 承認状態の規則は resolveCitations の resolveClauseApproval と同じ（`承認: canon` 以外は draft）。
 */

import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { DOCS_ROOT_PATTERN } from './oddRoots';
import { type DoctrineCitation, normalizeWhitespace } from './resolveCitations';

export interface DoctrineClause {
  readonly docPath: string;
  readonly section: string;
  readonly approval: 'canon' | 'draft';
  readonly claim: string | null;
  /**
   * この条項を引用した判断の ID。docPath が一致し、逐語引用が条項本文に含まれるもの。
   * section はエージェントの自由記述で検査されない（resolveCitations の SHORTCUT）ため鍵にしない
   */
  readonly citedBy: readonly number[];
}

export interface DoctrineCatalog {
  readonly available: boolean;
  readonly reason: null | 'docs_root_unresolved' | 'read_failed';
  readonly docsRoot: string | null;
  readonly clauses: readonly DoctrineClause[];
}

interface CitingJudgment {
  readonly id: number;
  readonly citations: readonly Pick<DoctrineCitation, 'docPath' | 'section' | 'quote'>[];
}

/** ファイル読取。テスト隔離のため注入する */
export interface DoctrineReader {
  readFile(filePath: string): string;
  listFiles(directory: string): string[];
}

const DEFAULT_READER: DoctrineReader = {
  readFile: (filePath) => readFileSync(filePath, 'utf8'),
  listFiles: (directory) => readdirSync(directory),
};

const APPROVAL_LINE = /^\s*-\s*承認:/;
const CLAIM_LINE = /^\s*-\s*主張:\s*/;

/** 引用の照合に使う条項本文（空白正規化済み）を持つ。応答には出さない */
type ParsedClause = Omit<DoctrineClause, 'citedBy'> & { readonly normalizedBody: string };

function toClause(docPath: string, section: string, lines: readonly string[]): ParsedClause | null {
  const approvalLine = lines.find((line) => APPROVAL_LINE.test(line));
  // 承認行の無い見出し（明文化済み重複・索引の節）は条項として数えない
  if (approvalLine === undefined) {
    return null;
  }
  const claimLine = lines.find((line) => CLAIM_LINE.test(line));
  return {
    docPath,
    section,
    approval: /承認:\s*canon\b/.test(approvalLine) ? 'canon' : 'draft',
    claim: claimLine === undefined ? null : claimLine.replace(CLAIM_LINE, '').trim(),
    normalizedBody: normalizeWhitespace(lines.join('\n')),
  };
}

/** `### 見出し` から次の `##`/`###` までを 1 条項として読む */
export function parseDoctrineClauses(docPath: string, body: string): Omit<DoctrineClause, 'citedBy'>[] {
  return parseClauseBlocks(docPath, body).map(({ normalizedBody: _body, ...visible }) => visible);
}

function parseClauseBlocks(docPath: string, body: string): ParsedClause[] {
  const clauses: ParsedClause[] = [];
  let section: string | null = null;
  let lines: string[] = [];
  const flush = (): void => {
    const clause = section === null ? null : toClause(docPath, section, lines);
    if (clause !== null) {
      clauses.push(clause);
    }
  };
  for (const line of body.split(/\r?\n/)) {
    if (/^#{2,3} /.test(line)) {
      flush();
      section = line.startsWith('### ') ? line.slice(4).trim() : null;
      lines = [];
    } else if (section !== null) {
      lines.push(line);
    }
  }
  flush();
  return clauses;
}

function citedBy(clause: ParsedClause, judgments: readonly CitingJudgment[]): number[] {
  const ids = judgments
    .filter((judgment) =>
      judgment.citations.some(
        (citation) => {
          const quote = normalizeWhitespace(citation.quote);
          return citation.docPath === clause.docPath && quote !== '' && clause.normalizedBody.includes(quote);
        },
      ),
    )
    .map((judgment) => judgment.id);
  return [...new Set(ids)];
}

function resolveDocsRoot(workspacePath: string, reader: DoctrineReader): string | null {
  let config: string;
  try {
    config = reader.readFile(path.join(workspacePath, 'CLAUDE.md'));
  } catch (error) {
    // CLAUDE.md が無いのは docsRoot 未設定のワークスペースで、読み取りの失敗ではない
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
  const match = DOCS_ROOT_PATTERN.exec(config);
  return match === null ? null : path.resolve(workspacePath, match[1]);
}

/**
 * 全条項を読む。読み取りの例外は onError へ渡し、reason を read_failed にして返す
 * （公開データには詳細を載せず、呼び出し側が incomplete に載せる）。
 */
export function readDoctrineCatalog(
  workspacePath: string,
  judgments: readonly CitingJudgment[],
  reader: DoctrineReader = DEFAULT_READER,
  onError: (error: unknown) => void = () => {},
): DoctrineCatalog {
  const unresolved: DoctrineCatalog = {
    available: false,
    reason: 'docs_root_unresolved',
    docsRoot: null,
    clauses: [],
  };
  let docsRoot: string | null = null;
  try {
    docsRoot = resolveDocsRoot(workspacePath, reader);
    if (docsRoot === null) {
      return unresolved;
    }
    const directory = path.join(docsRoot, 'spec', '92.doctrine');
    const names = reader
      .listFiles(directory)
      .filter((name) => name.endsWith('.ja.md'))
      .sort((a, b) => a.localeCompare(b));
    const clauses: DoctrineClause[] = [];
    for (const name of names) {
      const docPath = path.join(directory, name);
      for (const clause of parseClauseBlocks(docPath, reader.readFile(docPath))) {
        const { normalizedBody: _body, ...visible } = clause;
        clauses.push({ ...visible, citedBy: citedBy(clause, judgments) });
      }
    }
    return { available: true, reason: null, docsRoot, clauses };
  } catch (error) {
    onError(error);
    return { ...unresolved, reason: 'read_failed', docsRoot };
  }
}
