/**
 * CRLF（と単独の CR）の文書を、LF の文書と同じに扱うことの回帰テスト。
 *
 * VS Code 拡張は document.getText() を改行そのままで webview へ渡す。
 * 前処理が "\n" で行を区切るため、CRLF では行末に "\r" が残り、
 * 空行やコードブロックの行にまでハードブレイク（\）が足されていた。
 */
import { Editor } from "@anytime-markdown/markdown-core";

import { installVSCodeContentSync } from "../host/vanillaPageSeams";
import { tsvToCellContent } from "../plugins/tableCellMode/tableCellModeClipboard";
import { createTestEditor } from "../testUtils/createTestEditor";
import { getMarkdownFromEditor } from "../types";
import { IMAGE_COMMENTS_BLOCK_END, IMAGE_COMMENTS_BLOCK_START } from "../types/imageAnnotation";
import { preprocessMarkdown } from "../utils/frontmatterHelpers";
import {
  appendCommentData,
  applyMerge,
  computeDiff,
  normalizeLineEndings,
  parseMarkdownSections,
  preserveBlankLines,
  sanitizeMarkdown,
  splitByCodeBlocks,
} from "../utils/sanitizeMarkdown";

const LF_DOC = [
  "# 見出し",
  "",
  "段落 1 行目",
  "段落 2 行目",
  "",
  "```ts",
  "const a = 1 < 2;",
  "const b = 2;",
  "```",
  "",
  "- 項目 1",
  "- 項目 2",
  "",
  "| a | b |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "次の段落",
  "",
].join("\n");

const toCrlf = (s: string): string => s.replaceAll("\n", "\r\n");
const toCr = (s: string): string => s.replaceAll("\n", "\r");

describe("normalizeLineEndings", () => {
  test("CRLF を LF にそろえる", () => {
    expect(normalizeLineEndings("a\r\nb\r\n")).toBe("a\nb\n");
  });

  test("単独の CR を LF にそろえる", () => {
    expect(normalizeLineEndings("a\rb\r")).toBe("a\nb\n");
  });

  test("混在していても、改行の数を変えない", () => {
    expect(normalizeLineEndings("a\r\n\rb\n\r\nc")).toBe("a\n\nb\n\nc");
  });

  test("CR を含まない文字列は同じ参照のまま返す", () => {
    const s = "a\nb\n";
    expect(normalizeLineEndings(s)).toBe(s);
  });
});

describe("前処理は改行コードに依存しない", () => {
  test.each([
    ["CRLF", toCrlf],
    ["CR", toCr],
  ])("sanitizeMarkdown: %s でも LF と同じ結果", (_name, convert) => {
    expect(sanitizeMarkdown(convert(LF_DOC))).toBe(sanitizeMarkdown(LF_DOC));
  });

  test.each([
    ["CRLF", toCrlf],
    ["CR", toCr],
  ])("preserveBlankLines: %s でも LF と同じ結果", (_name, convert) => {
    expect(preserveBlankLines(convert(LF_DOC))).toBe(preserveBlankLines(LF_DOC));
  });

  test("CRLF の空行に「\\」だけの行を作らない", () => {
    const out = preserveBlankLines(sanitizeMarkdown(toCrlf(LF_DOC)));
    expect(out).not.toContain("\r");
    expect(out.split("\n").filter((l) => l === "\\")).toEqual([]);
  });

  test("CRLF のコードブロックを 1 つのコードブロックとして切り出す", () => {
    const parts = splitByCodeBlocks(toCrlf(LF_DOC));
    const code = parts.filter((p) => p.startsWith("```"));
    expect(code).toEqual(["```ts\nconst a = 1 < 2;\nconst b = 2;\n```"]);
  });

  test("CRLF のコードブロックの中身を HTML サニタイズに通さない", () => {
    const md = toCrlf("```html\n<script>alert(1)</script>\n<b>x</b> a < b && c > d\n```\n");
    expect(sanitizeMarkdown(md)).toBe("```html\n<script>alert(1)</script>\n<b>x</b> a < b && c > d\n```\n");
  });

  test("preprocessMarkdown: frontmatter 付きの CRLF 文書でも本文は LF と同じ", () => {
    const doc = "---\ntitle: t\n---\n\n" + LF_DOC;
    const lf = preprocessMarkdown(doc);
    const crlf = preprocessMarkdown(toCrlf(doc));
    expect(crlf.frontmatter).toBe(lf.frontmatter);
    expect(crlf.body).toBe(lf.body);
  });
});

describe("CRLF 文書のラウンドトリップ", () => {
  let editor: Editor;
  afterEach(() => editor?.destroy());

  function roundTrip(md: string): string {
    editor = createTestEditor({ withMarkdown: true });
    editor.commands.setContent(preprocessMarkdown(md).body);
    return getMarkdownFromEditor(editor);
  }

  test("CRLF で読み込んだ文書の書き出しは、LF で読み込んだ時と同じ", () => {
    expect(roundTrip(toCrlf(LF_DOC))).toBe(roundTrip(LF_DOC));
  });

  test("書き出しに、読み込み時に足した「\\」が残らない", () => {
    const out = roundTrip(toCrlf("# 見出し\n\n本文\n\n```ts\nconst a = 1;\n```\n\n末尾\n"));
    expect(out).not.toContain("\\");
    expect(out).not.toContain("\r");
  });
});

describe("本文の後ろのデータブロックを CRLF でも読む", () => {
  test("コメントのデータブロック", () => {
    const comments = new Map([
      ["c1", { id: "c1", text: "直す", resolved: false, createdAt: "2026-12-27T00:00:00.000Z" }],
    ]);
    const doc = appendCommentData("# 見出し\n\n本文\n", comments);
    const lf = preprocessMarkdown(doc);
    const crlf = preprocessMarkdown(toCrlf(doc));
    expect(lf.comments.size).toBe(1);
    expect([...crlf.comments]).toEqual([...lf.comments]);
    expect(crlf.body).toBe(lf.body);
  });

  test("画像注釈のデータブロック", () => {
    const doc =
      "# 見出し\n\n![a](a.png)\n" +
      IMAGE_COMMENTS_BLOCK_START +
      'img0:a.png=[{"id":"r1","type":"rect","x1":1,"y1":2,"x2":3,"y2":4,"color":"#ef4444"}]' +
      IMAGE_COMMENTS_BLOCK_END;
    const lf = preprocessMarkdown(doc);
    const crlf = preprocessMarkdown(toCrlf(doc));
    expect(lf.imageAnnotations.size).toBe(1);
    expect([...crlf.imageAnnotations]).toEqual([...lf.imageAnnotations]);
    expect(crlf.body).toBe(lf.body);
  });
});

describe("差分とセクション解析は改行コードに依存しない", () => {
  test("改行コードだけが違う文書は、差分なしになる", () => {
    const diff = computeDiff(toCrlf(LF_DOC), LF_DOC);
    expect(diff.blocks).toEqual([]);
  });

  test("マージの結果に CR が混ざらない", () => {
    const left = toCrlf("a\nB\nc\n");
    const right = "a\nb\nc\n";
    const diff = computeDiff(left, right);
    expect(diff.blocks).toHaveLength(1);
    const merged = applyMerge(left, right, diff.blocks[0], "left-to-right");
    expect(merged.newLeftText).not.toContain("\r");
    expect(merged.newRightText).toBe("a\nB\nc\n");
  });

  test("CRLF の文書でも見出しを認識する", () => {
    const lf = parseMarkdownSections("# A\n\n本文\n\n## B\n\n本文\n");
    const crlf = parseMarkdownSections(toCrlf("# A\n\n本文\n\n## B\n\n本文\n"));
    expect(crlf).toEqual(lf);
    expect(crlf[0].heading).toBe("A");
  });
});

describe("貼り付け", () => {
  test("CRLF の TSV を、行末のセルに CR を残さずに分ける", () => {
    expect(tsvToCellContent("a\tb\r\nc\td\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
});

describe("VS Code からの外部変更の反映", () => {
  let editor: Editor;
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    editor?.destroy();
  });

  const send = (content: string): void => {
    globalThis.dispatchEvent(new CustomEvent("vscode-set-content", { detail: content }));
  };

  test("WYSIWYG: CRLF で届いた内容を LF と同じに読み込む", () => {
    editor = createTestEditor({ withMarkdown: true });
    dispose = installVSCodeContentSync(editor, {
      getSourceMode: () => false,
      setSourceText: () => undefined,
      setFrontmatter: () => undefined,
    });
    send(LF_DOC);
    const fromLf = getMarkdownFromEditor(editor);
    send("# 別の内容\n");
    send(toCrlf(LF_DOC));
    expect(getMarkdownFromEditor(editor)).toBe(fromLf);
  });

  test("WYSIWYG: 同じ内容が CRLF で届いても、エディタを差し替えない", () => {
    editor = createTestEditor({ withMarkdown: true });
    const onEditorApplied = jest.fn();
    dispose = installVSCodeContentSync(editor, {
      getSourceMode: () => false,
      setSourceText: () => undefined,
      setFrontmatter: () => undefined,
      onEditorApplied,
    });
    const doc = "# 見出し\n\n本文";
    send(doc);
    expect(getMarkdownFromEditor(editor)).toBe(doc);
    onEditorApplied.mockClear();
    send(toCrlf(doc));
    expect(onEditorApplied).not.toHaveBeenCalled();
  });

  test("ソースモード: テキストエリアへ渡す全文を LF にする", () => {
    editor = createTestEditor({ withMarkdown: true });
    const setSourceText = jest.fn();
    const setFrontmatter = jest.fn();
    dispose = installVSCodeContentSync(editor, {
      getSourceMode: () => true,
      setSourceText,
      setFrontmatter,
    });
    send(toCrlf("---\ntitle: t\n---\n\n# 見出し\n\n本文\n"));
    expect(setSourceText).toHaveBeenCalledWith("---\ntitle: t\n---\n\n# 見出し\n\n本文\n");
    expect(setFrontmatter).toHaveBeenCalledWith("title: t");
  });
});
