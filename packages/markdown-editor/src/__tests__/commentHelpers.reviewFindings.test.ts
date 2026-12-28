/**
 * 全体レビュー（2026-12-28）の指摘 8: コメントの `\` の直後の n が、開き直すと改行に化ける。
 */
import { appendCommentData, type InlineComment, parseCommentData } from "@anytime-markdown/markdown-engine";

function roundTrip(text: string): string | undefined {
  const comments = new Map<string, InlineComment>([
    ["c1", { id: "c1", text, resolved: false, createdAt: "2026-12-28T00:00:00.000Z" }],
  ]);
  return parseCommentData(appendCommentData("body", comments)).comments.get("c1")?.text;
}

describe("コメント本文の保存と復元", () => {
  test.each([
    String.raw`C:\new`,
    String.raw`a\\nb`,
    "line1\nline2",
    "tab\\\nnext",
    String.raw`\n`,
    "\\",
  ])("%j は保存して読み直しても変わらない", (text) => {
    expect(roundTrip(text)).toBe(text);
  });
});
