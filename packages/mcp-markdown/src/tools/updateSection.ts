import fs from 'node:fs/promises';
import { appendAgentEdit } from '../utils/agentEditLedger';
import { resolveSecurePath, validateFileExtension } from '../utils/securePath';
import { assertNoLockViolation } from '../utils/sectionLockGuard';
import { selectHeadingTarget } from '../utils/headingTarget';
import { extractHeadingsFromText } from './getOutline';
import { getSectionFromText } from './getSection';

const ALLOWED_EXTENSIONS = ['.md', '.markdown'];

export interface UpdateSectionInput {
  path: string;
  heading: string;
  content: string;
  /** 同一見出しが複数あるときの指名（1-based）。未指定で複数一致なら曖昧エラー。 */
  occurrence?: number;
}

/** update_section の差分サマリ（本文を返さずに検証できるようにする）。 */
export interface UpdateSectionSummary {
  path: string;
  heading: string;
  occurrence?: number;
  /** 置換前セクションの行数。 */
  oldLines: number;
  /** 新 content の行数。 */
  newLines: number;
  /** ファイル全体のバイト増減（UTF-8）。 */
  bytesDelta: number;
  warnings: string[];
}

/**
 * Replace a section in markdown text identified by its heading.
 * Throws when the heading is ambiguous (duplicates without occurrence).
 */
export function updateSectionInText(
  markdown: string,
  heading: string,
  newContent: string,
  occurrence?: number,
): string {
  // 差し込む節を文書の改行コードにそろえる。CRLF 文書へ LF の節を入れると改行コードが混在する
  const section = markdown.includes('\r\n') ? newContent.replace(/\r?\n/g, '\r\n') : newContent;
  const headingMatch = /^(#{1,6})\s+(\S.*)?$/.exec(heading);
  if (!headingMatch) {
    throw new Error(`Invalid heading format: ${heading}`);
  }

  const targetLevel = headingMatch[1].length;
  const targetText = (headingMatch[2] ?? '').trimEnd();

  const lines = markdown.split('\n');
  const headings = extractHeadingsFromText(markdown);

  const matches = headings.filter(
    (h) => h.level === targetLevel && h.text === targetText,
  );
  const targetHeading = selectHeadingTarget(matches, heading, occurrence);
  if (!targetHeading) {
    throw new Error(`Heading not found: ${heading}`);
  }

  const startLineIdx = targetHeading.line - 1;

  const nextHeading = headings.find(
    (h) => h.line > targetHeading.line && h.level <= targetLevel,
  );

  const endLineIdx = nextHeading ? nextHeading.line - 1 : lines.length;

  const before = lines.slice(0, startLineIdx).join('\n');
  const after = lines.slice(endLineIdx).join('\n');
  // 後ろに節が続くのに content が改行で終わらないと、次の見出しが本文の最終行につながる
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const body = after && !section.endsWith('\n') ? section + eol : section;

  return (before ? before + '\n' : '') + body + after;
}

/** content の先頭行を点検し、見出し欠落・見出し変更（リネーム）を警告として返す。 */
function collectContentWarnings(heading: string, newContent: string): string[] {
  const warnings: string[] = [];
  const firstLine = newContent.split('\n').find((l) => l.trim() !== '') ?? '';
  if (!/^#{1,6}\s+/.test(firstLine)) {
    warnings.push(
      `content does not start with a heading line; the section heading "${heading}" will be removed`,
    );
  } else if (firstLine.trimEnd() !== heading.trimEnd()) {
    warnings.push(
      `content starts with a different heading ("${firstLine.trimEnd()}"); the section heading "${heading}" will be renamed`,
    );
  }
  return warnings;
}

/** content 先頭側の最初の ATX 見出し行（`#` 付き・末尾空白除去）。無ければ null。 */
export function extractFirstHeadingLine(content: string): string | null {
  for (const line of content.split('\n')) {
    if (/^#{1,6}\s+\S/.test(line)) return line.trimEnd();
  }
  return null;
}

export async function updateSection(
  input: UpdateSectionInput,
  rootDir: string,
): Promise<UpdateSectionSummary> {
  validateFileExtension(input.path, ALLOWED_EXTENSIONS);
  const filePath = resolveSecurePath(rootDir, input.path);
  const content = await fs.readFile(filePath, 'utf-8');
  const oldSection = getSectionFromText(content, input.heading, input.occurrence);
  const updated = updateSectionInText(content, input.heading, input.content, input.occurrence);
  assertNoLockViolation(content, updated, input.path);
  await fs.writeFile(filePath, updated, 'utf-8');
  await appendAgentEdit(rootDir, {
    at: new Date().toISOString(),
    path: input.path,
    tool: 'update_section',
    // 見出し行ごと書き換えた場合、台帳には文書に残る新しい見出しを記録する（レビュー指摘 #4）
    heading: extractFirstHeadingLine(input.content) ?? input.heading,
    ...(input.occurrence !== undefined ? { occurrence: input.occurrence } : {}),
  });
  return {
    path: input.path,
    heading: input.heading,
    ...(input.occurrence !== undefined ? { occurrence: input.occurrence } : {}),
    oldLines: oldSection === null ? 0 : oldSection.split('\n').length,
    newLines: input.content.split('\n').length,
    bytesDelta: Buffer.byteLength(updated, 'utf-8') - Buffer.byteLength(content, 'utf-8'),
    warnings: collectContentWarnings(input.heading, input.content),
  };
}
