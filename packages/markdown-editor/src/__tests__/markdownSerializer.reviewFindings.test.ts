import { postprocessMathBlock } from "@anytime-markdown/markdown-engine";
import type { Editor } from "@anytime-markdown/markdown-core";

import { createTestEditor } from "../testUtils/createTestEditor";
import { getMarkdownFromEditor } from "../utils/markdownSerializer";
import { preserveBlankLines, sanitizeMarkdown } from "../utils/sanitizeMarkdown";

const bashLines = ["curl \\", "  -X POST \\", "  https://example.com"];

describe("保存時のコードブロックの往復", () => {
  let editor: Editor;
  afterEach(() => editor?.destroy());

  function fullRoundTrip(md: string): string {
    editor?.destroy();
    editor = createTestEditor({ withMarkdown: true, withTable: true });
    editor.commands.setContent(preserveBlankLines(sanitizeMarkdown(md)));
    return getMarkdownFromEditor(editor);
  }

  test("bash の継続行の字下げを保持する", () => {
    const md = ["```bash", ...bashLines, "```"].join("\n");
    expect(fullRoundTrip(md)).toBe(md);
  });

  test("引用に見える行の間の空行を保持する", () => {
    const md = "```text\n> a\n\n> b\n```";
    expect(fullRoundTrip(md)).toBe(md);
  });

  test("表に見える行のエスケープと文字参照を保持する", () => {
    const md = "```text\n| a\\.b | &lt; |\n```";
    expect(fullRoundTrip(md)).toBe(md);
  });

  test("コード中の画像 URL のクエリを保持し、実際の画像のクエリを除去する", () => {
    const code = "```text\n![x](a.png?t=123)\n```";
    expect(fullRoundTrip(`${code}\n\n![y](b.png?t=456)`)).toBe(`${code}\n\n![y](b.png)`);
  });

  test("リスト項目のコードブロックでも bash の継続行の字下げを保持する", () => {
    const fenced = ["```bash", ...bashLines, "```"].map((line) => `  ${line}`).join("\n");
    const md = `- 実行手順\n\n${fenced}`;
    const saved = fullRoundTrip(md);

    expect(saved).toContain(fenced);
    expect(editor.state.doc.firstChild?.firstChild?.lastChild?.type.name).toBe("codeBlock");
  });

  test("六つのバッククォートを含むコードが二度の保存後も一つのブロックに戻る", () => {
    const content = "before\n``````\nafter";
    const md = ["```````text", content, "```````"].join("\n");
    const saved = fullRoundTrip(md);

    expect(fullRoundTrip(saved)).toBe(saved);
    // StarterKit が末尾に空段落を追加するため、コードブロックだけを数える。
    const codeBlocks: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "codeBlock") codeBlocks.push(node.textContent);
    });
    expect(codeBlocks).toEqual([content]);
    expect(saved).toBe(md);
  });

  test("表のセルに文字として書いたタグを、保存で本物のタグにしない", () => {
    const md = "| col |\n| --- |\n| use &lt;div&gt; and a &lt; b |";
    const saved = fullRoundTrip(md);
    expect(saved).not.toMatch(/<div/);
    expect(saved).toContain("a < b");
    // 読み直しても文字が残る
    expect(fullRoundTrip(saved)).toBe(saved);
  });
});

describe("数式の後処理（マージ前レビュー 2026-12-28）", () => {
  test("長いフェンスの中の ```math を $$ に変えない", () => {
    const md = "````md\n```math\nx\n```\n````";
    expect(postprocessMathBlock(md)).toBe(md);
  });

  test("行頭の ```math のフェンスは $$ に変える", () => {
    expect(postprocessMathBlock("a\n\n```math\nx\n```\n\nb")).toBe("a\n\n$$\nx\n$$\n\nb");
    expect(postprocessMathBlock("```math\nx")).toBe("$$\nx\n$$");
  });
});

describe("数式の後処理の閉じフェンス判定（再レビュー 2026-12-28）", () => {
  test("閉じフェンスの判定をコードフェンスと同じにする", () => {
    // 末尾が NBSP の行は閉じフェンスではない
    expect(postprocessMathBlock("```math\nx\n```\u00A0")).toBe("$$\nx\n```\u00A0\n$$");
  });
});
