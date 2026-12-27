import { detectTrust, clipSegments } from '../../utils/trustBoundary';
describe('detectTrust', () => {
  it.each([
    ['# Title', 'workspace'],
    ['---\ntrust: external\n---\nBody', 'external'],
    ['---\ntrust: other\n---', 'workspace'],
    ['---\n: bad: [\n---', 'unknown'],
  ])('detects boundary for %s', (markdown, boundary) => {
    expect(detectTrust(markdown).boundary).toBe(boundary);
  });

  it('detects the trailing comment block with absolute line numbers', () => {
    expect(detectTrust('# T\n\n<!-- comments\nnote\n-->\n  ').untrustedSegments)
      .toEqual([{ kind: 'comment', startLine: 3, endLine: 5 }]);
  });

  it('detects the trailing comment block of a CRLF document at the same lines', () => {
    expect(detectTrust('# T\r\n\r\n<!-- comments\r\nnote\r\n-->\r\n').untrustedSegments)
      .toEqual([{ kind: 'comment', startLine: 3, endLine: 5 }]);
  });

  // 単独の CR もエディタは改行として読む。CR を 1 つ挟むだけで報告を外せないこと。
  it('detects the trailing comment block written with lone CR', () => {
    expect(detectTrust('# T\n\nbody\r<!-- comments\rnote\r-->\n').untrustedSegments)
      .toEqual([{ kind: 'comment', startLine: 3, endLine: 3 }]);
  });

  it('closes a fence whose lines are separated by a lone CR', () => {
    expect(detectTrust('~~~\r~~~\nhttps://evil.example/').untrustedSegments)
      .toEqual([{ kind: 'embed', startLine: 2, endLine: 2 }]);
  });

  it('detects a standalone URL after a lone CR, at the LF-based line', () => {
    expect(detectTrust('a\nbody\rhttps://evil.example/\nb').untrustedSegments)
      .toEqual([{ kind: 'embed', startLine: 2, endLine: 2 }]);
  });

  it('keeps LF-based line numbers in a document mixing CR, CRLF and LF', () => {
    expect(detectTrust('a\r\nx\ry\nhttps://example.com\r\n\n<!-- comments\r\nnote\n-->').untrustedSegments)
      .toEqual([
        { kind: 'embed', startLine: 3, endLine: 3 },
        { kind: 'comment', startLine: 5, endLine: 7 },
      ]);
  });

  it('only accepts the last comment block followed by whitespace', () => {
    expect(detectTrust('# T\n<!-- comments\nx\n-->\nbody').untrustedSegments).toEqual([]);
    expect(detectTrust('# T\n<!-- comments\nx\n-->\nbody\n<!-- comments\ny\n-->').untrustedSegments)
      .toEqual([{ kind: 'comment', startLine: 6, endLine: 8 }]);
    expect(detectTrust('# T\n<!-- comments\nunclosed').untrustedSegments).toEqual([]);
  });

  it('detects standalone embeds but not inline links or multiple links', () => {
    const doc = ' https://example.com \n[Link](http://example.com)\n<https://example.com>\ntext https://example.com\n[a](https://a) [b](https://b)';
    expect(detectTrust(doc).untrustedSegments).toEqual([1, 2, 3].map(line => ({ kind: 'embed', startLine: line, endLine: line })));
  });

  it.each(['```', '~~~'])('ignores URLs inside %s fences', fence => {
    expect(detectTrust(`${fence}text\nhttps://inside\n${fence}\nhttps://outside`).untrustedSegments)
      .toEqual([{ kind: 'embed', startLine: 4, endLine: 4 }]);
  });

  it('requires matching fence characters and sufficient closing length', () => {
    expect(detectTrust('````\n```\nhttps://inside\n~~~~\nhttps://inside\n````\nhttps://outside').untrustedSegments)
      .toEqual([{ kind: 'embed', startLine: 7, endLine: 7 }]);
  });

  it('clips intersections without changing input or coordinates', () => {
    const segments = [{ kind: 'comment' as const, startLine: 2, endLine: 8 }, { kind: 'embed' as const, startLine: 10, endLine: 10 }];
    expect(clipSegments(segments, 4, 6)).toEqual([{ kind: 'comment', startLine: 4, endLine: 6 }]);
    expect(clipSegments(segments, 8, 10)).toEqual([{ kind: 'comment', startLine: 8, endLine: 8 }, segments[1]]);
    expect(clipSegments(segments, 11, 12)).toEqual([]);
    expect(segments[0].startLine).toBe(2);
  });
});
