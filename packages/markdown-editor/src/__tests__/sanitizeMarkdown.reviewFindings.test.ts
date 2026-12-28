/**
 * 全体レビュー（2026-12-28）で見つかった、読み込みと保存で文書が壊れる不具合の再発防止。
 */
import {
  preserveBlankLines,
  restoreBlankLines,
  sanitizeMarkdown,
  splitByCodeBlocks,
} from "@anytime-markdown/markdown-engine";

describe("平文の < と > を HTML として扱わない", () => {
  test("< の直後に英字があっても、後ろの文章を消さない", () => {
    const md = "if a<b then\n\nsecond paragraph\n\nthird paragraph";
    const result = sanitizeMarkdown(md);
    expect(result).toContain("second paragraph");
    expect(result).toContain("third paragraph");
    expect(result).toContain("b then");
  });

  test("閉じない < は、タグとして解釈されない形で残す", () => {
    const result = sanitizeMarkdown("<div onmouseover=alert(1)\n\nnext");
    expect(result).not.toMatch(/<div/);
    expect(result).toContain("next");
  });

  test("閉じない title や svg の後ろの文章を消さない", () => {
    expect(sanitizeMarkdown("the <title> tag\n\nnext")).toContain("next");
    expect(sanitizeMarkdown("the <svg> element\n\nnext")).toContain("next");
    expect(sanitizeMarkdown("open <!-- comment\n\nnext")).toContain("next");
  });

  test("比較の記号と引用の > は書き換えない", () => {
    const md = "a < b and c > d\n\n> quote\n\nx <= y, x <3, AT&T";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("許可していないタグは、これまでどおり取り除く", () => {
    expect(sanitizeMarkdown('<img src=x onerror="alert(1)">')).toBe("");
    expect(sanitizeMarkdown("a<script>alert(1)</script>b")).toBe("ab");
    expect(sanitizeMarkdown("H<sub>2</sub>O<br>x")).toBe("H<sub>2</sub>O<br>x");
  });
});

describe("実体参照をタグへ戻さない", () => {
  test("&lt; と &gt; で書いた文字は、そのまま残す", () => {
    const md = "use &lt;div&gt; tag and &lt;img src=x onerror=alert(1)&gt; end";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("&amp; と &nbsp; と数値の実体参照を書き換えない", () => {
    const md = "A &amp; B&nbsp;C &#169; &#x3C;b&#x3E; &copy;";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("中身を文字として残す要素から、タグを作らない", () => {
    const result = sanitizeMarkdown("<textarea><img src=x onerror=alert(1)></textarea>");
    expect(result).not.toMatch(/<img/);
    expect(result).not.toMatch(/<textarea/);
  });

  test("書式の崩れたタグは、タグとして残さない", () => {
    for (const md of [
      "<div onmouseover=alert(1)//>x",
      "<div/onmouseover=alert(1)>x",
      '<img title="<" onerror=alert(1)>',
      '<img src="x"onerror="alert(1)">',
      "<<img src=x onerror=alert(1)>",
    ]) {
      const result = sanitizeMarkdown(md);
      expect(result).not.toMatch(/<(div|img)/i);
    }
  });
});

describe("コードフェンスの種類と長さを見分ける", () => {
  test("~~~ のフェンスの中身をサニタイズしない", () => {
    const md = "~~~html\n<div>a</div>\nfoo\nbar\n~~~";
    expect(sanitizeMarkdown(md)).toBe(md);
    expect(preserveBlankLines(sanitizeMarkdown(md))).toBe(md);
  });

  test("長いフェンスは、内側の短いフェンスで終わらない", () => {
    const md = "````md\n```html\n<div>a</div>\n```\n<b>x</b>\n````\n\nafter <b>y</b>";
    const parts = splitByCodeBlocks(md);
    expect(parts[0]).toBe("````md\n```html\n<div>a</div>\n```\n<b>x</b>\n````");
    expect(sanitizeMarkdown(md)).toBe("````md\n```html\n<div>a</div>\n```\n<b>x</b>\n````\n\nafter y");
  });

  test("閉じフェンスは、空白 3 つまでの字下げを許す", () => {
    const md = "```\n<b>x</b>\n   ```\n<b>y</b>";
    expect(splitByCodeBlocks(md)).toEqual(["```\n<b>x</b>\n   ```", "\n<b>y</b>"]);
  });

  test("情報文字列にバッククォートを含む行は、フェンスの始まりにしない", () => {
    expect(splitByCodeBlocks("``` a`b\n<b>x</b>\n")).toEqual(["``` a`b\n<b>x</b>\n"]);
  });

  test("閉じないフェンスは、文書の終わりまでをコードとして扱う", () => {
    const md = "text\n\n```html\n<div>a</div>\nfoo";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("parts をつなぐと元の文字列に戻る", () => {
    const md = "a\n~~~\nx\n~~~\nb\n````\n```\n````\nc\n```js\ny\n```\n";
    expect(splitByCodeBlocks(md).join("")).toBe(md);
  });
});

describe("元からある ZWNJ と ZWSP を残す", () => {
  const ZWNJ = "\u200C";
  const ZWSP = "\u200B";

  test("単語の中の ZWNJ を保存で消さない", () => {
    const md = `\u0645\u06CC${ZWNJ}\u062E\u0648\u0627\u0647\u0645\n\n# h\ntext${ZWNJ}\n\nnext`;
    expect(restoreBlankLines(preserveBlankLines(md))).toBe(md);
  });

  test("行末の ZWSP を改行ごと消さない", () => {
    const md = `line${ZWSP}\nnext\n\n\n\nafter`;
    const restored = restoreBlankLines(preserveBlankLines(md).replaceAll("\\\n", "\n"));
    expect(restored).toBe(md);
  });

  test("コードブロックの中の ZWNJ を消さない", () => {
    const md = "```\na" + ZWNJ + "b\n```\n";
    expect(restoreBlankLines(preserveBlankLines(md))).toBe(md);
  });
});
