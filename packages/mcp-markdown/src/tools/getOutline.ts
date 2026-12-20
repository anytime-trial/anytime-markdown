import fs from 'node:fs/promises';
import { resolveSecurePath, validateFileExtension } from '../utils/securePath';

const ALLOWED_EXTENSIONS = ['.md', '.markdown'];

export interface HeadingNode {
  level: number;
  text: string;
  line: number;
}

export interface GetOutlineInput {
  path: string;
}

export function extractHeadingsFromText(markdown: string): HeadingNode[] {
  const lines = markdown.split('\n');
  const headings: HeadingNode[] = [];
  let fence: { character: string; length: number } | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (fence) {
      const closing = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (closing && closing[1][0] === fence.character && closing[1].length >= fence.length) {
        fence = undefined;
      }
      continue;
    }

    const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (opening && (opening[1][0] === '~' || !opening[2].includes('`'))) {
      fence = { character: opening[1][0], length: opening[1].length };
      continue;
    }

    const match = /^(#{1,6})\s+(\S.*)?$/.exec(line);
    if (match) {
      headings.push({
        level: match[1].length,
        text: (match[2] ?? '').trimEnd(),
        line: i + 1,
      });
    }
  }

  return headings;
}

export async function getOutline(input: GetOutlineInput, rootDir: string): Promise<HeadingNode[]> {
  validateFileExtension(input.path, ALLOWED_EXTENSIONS);
  const filePath = resolveSecurePath(rootDir, input.path);
  const content = await fs.readFile(filePath, 'utf-8');
  return extractHeadingsFromText(content);
}
