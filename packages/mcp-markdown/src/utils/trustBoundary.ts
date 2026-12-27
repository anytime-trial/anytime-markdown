import { parseMatter } from '@anytime-trial/markdown-catalog';

export type TrustBoundary = 'workspace' | 'external' | 'unknown';
export interface UntrustedSegment {
  kind: 'comment' | 'embed';
  /** 1-based, inclusive file line numbers. */
  startLine: number;
  endLine: number;
}
export interface TrustInfo {
  boundary: TrustBoundary;
  untrustedSegments: UntrustedSegment[];
}

interface LogicalLine {
  text: string;
  /** 1-based file line number, counted by LF only (the way getSection counts). */
  line: number;
}

/**
 * 判定に使う行へ分ける。CRLF と単独の CR も行の区切りとして読む（エディタと同じ）。
 * 行番号は LF だけで数える。CR を LF に置き換えて数えると、getSection の行番号とずれる。
 * Why not: CR を区切りにしない。CR を 1 つ挟むだけで、コメントや埋め込みの報告を外せてしまう。
 */
function toLogicalLines(source: string): LogicalLine[] {
  return source.split('\n').flatMap((lfLine, index) => {
    const body = lfLine.endsWith('\r') ? lfLine.slice(0, -1) : lfLine;
    return body.split('\r').map(text => ({ text, line: index + 1 }));
  });
}

export function detectTrust(source: string): TrustInfo {
  let boundary: TrustBoundary;
  try {
    boundary = parseMatter(source).data.trust === 'external' ? 'external' : 'workspace';
  } catch {
    boundary = 'unknown';
  }
  const lines = toLogicalLines(source);
  const markdown = lines.map(l => l.text).join('\n');
  /** markdown 内の位置を、元の文書の行番号へ直す。 */
  const lineAt = (offset: number): number =>
    lines[markdown.slice(0, offset).split('\n').length - 1].line;
  const untrustedSegments: UntrustedSegment[] = [];
  // Keep the exact trailing-block rules of markdown-engine/commentHelpers.
  const commentStart = '\n<!-- comments\n';
  const commentEnd = '\n-->';
  const start = markdown.lastIndexOf(commentStart);
  if (start !== -1) {
    const end = markdown.indexOf(commentEnd, start + commentStart.length);
    if (end !== -1 && markdown.slice(end + commentEnd.length).trim() === '') {
      untrustedSegments.push({
        kind: 'comment',
        startLine: lineAt(start + 1),
        endLine: lineAt(end + 1),
      });
    }
  }

  let fence: { char: string; length: number } | undefined;
  lines.forEach(({ text, line }) => {
    const trimmed = text.trim();
    const marker = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence) {
      if (marker && marker[1].startsWith(fence.char) && marker[1].length >= fence.length
        && trimmed.slice(marker[1].length).trim() === '') {
        fence = undefined;
      }
      return;
    }
    if (marker && (!marker[1].startsWith('`') || !trimmed.slice(marker[1].length).includes('`'))) {
      fence = { char: marker[1][0], length: marker[1].length };
      return;
    }
    if (/^https?:\/\/\S+$/.test(trimmed)
      || /^\[[^[\]\r\n]*\]\(https?:\/\/[^\s)]+\)$/.test(trimmed)
      || /^<https?:\/\/[^\s<>]+>$/.test(trimmed)) {
      untrustedSegments.push({ kind: 'embed', startLine: line, endLine: line });
    }
  });
  untrustedSegments.sort((a, b) => a.startLine - b.startLine);
  return { boundary, untrustedSegments };
}

export function clipSegments(segments: UntrustedSegment[], startLine: number, endLine: number): UntrustedSegment[] {
  return segments.flatMap(segment => {
    const start = Math.max(segment.startLine, startLine);
    const end = Math.min(segment.endLine, endLine);
    return start <= end ? [{ ...segment, startLine: start, endLine: end }] : [];
  });
}
