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

export function detectTrust(source: string): TrustInfo {
  // CRLF のままだと、下の "\n<!-- comments\n" が一致せず、コメントのブロックを untrusted として報告しない。
  // CRLF → LF は行数を変えないので、返す行番号は元の文書と同じになる。
  const markdown = source.replaceAll('\r\n', '\n');
  let boundary: TrustBoundary;
  try {
    boundary = parseMatter(markdown).data.trust === 'external' ? 'external' : 'workspace';
  } catch {
    boundary = 'unknown';
  }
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
        startLine: markdown.slice(0, start + 1).split('\n').length,
        endLine: markdown.slice(0, end + 1).split('\n').length,
      });
    }
  }

  let fence: { char: string; length: number } | undefined;
  markdown.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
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
      untrustedSegments.push({ kind: 'embed', startLine: index + 1, endLine: index + 1 });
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
