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

function renderWithMarkdownIt(md: string): string {
  // エディタが読み込みに使うパーサと同じ設定（HTML を通す）で描画する
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const MarkdownIt = require("markdown-it");
  return new MarkdownIt({ html: true }).render(md);
}

describe("マージ前レビューの指摘（2026-12-28）", () => {
  test("字下げした開始フェンスの閉じ行を、新しい開始とみなさない", () => {
    const result = sanitizeMarkdown("  ~~~text\n  code\n~~~\n<b>after</b>");
    expect(result).not.toContain("<b>");
    expect(result).toBe("~~~text\ncode\n~~~\nafter");
  });

  // リスト項目の中か外かで、Markdown のパーサがコードを終える位置が変わる形。
  // どちらに読まれても、タグが HTML として残らないことをパーサの出力で確かめる。
  test.each([
    "1. a\n   ```\n   code\n<img src=x onerror=alert(1)>\n",
    "1. a\n   ```\n   code\n<img src=x onerror=alert(1)>\n```\n",
    "  ~~~text\ncode\n~~~\n<b>after</b>",
    "- a\n  ```\n  x\n```\nfoo\n```\n<img src=x onerror=alert(1)>",
    "- a\n  ```\n  x\n     ```\n  <img src=x onerror=alert(1)>",
    "  ```\n  x\n     ```\n<img src=x onerror=alert(1)>\n  ```\n<img src=y onerror=alert(2)>",
  ])("字下げしたフェンスの読み方が分かれる文書でも、タグを HTML として残さない: %j", (md) => {
    const html = renderWithMarkdownIt(preserveBlankLines(sanitizeMarkdown(md)));
    expect(html).not.toMatch(/<(img|b)\b/);
  });

  test.each([
    "<hr>\n`\n<img src=x onerror=alert(1)>\n`",
    "<hr> `\n<img src=x onerror=alert(1)>\n`",
    "<hr>\n    ```\n<img src=x onerror=alert(1)>\n    ```",
    "<div><kbd>\n`\n<img src=x onerror=alert(1)>\n`",
  ])("HTML ブロックの中のバッククォートを、コードとして素通ししない: %j", (md) => {
    const html = renderWithMarkdownIt(preserveBlankLines(sanitizeMarkdown(md)));
    expect(html).not.toMatch(/<img\b/);
  });

  test("HTML ブロックにならない行のインラインコードは保つ", () => {
    const md = "<kbd>Ctrl</kbd> + `<Tab>`\n";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("行頭へ寄せても、字下げの深いフェンス記号の行をコードの中身のまま保つ", () => {
    const html = renderWithMarkdownIt(sanitizeMarkdown("  ~~~\n  foo\n    ~~~\nbar\n  ~~~\n# title"));
    expect(html).toContain("<h1>title</h1>");
    expect(html).toMatch(/<code>foo\n {2}~~~\nbar\n<\/code>/);
  });

  test("リスト項目の中の閉じていないフェンスが、次の項目と後ろの本文を取り込まない", () => {
    const html = renderWithMarkdownIt(sanitizeMarkdown("- item\n  ~~~\n  code\n- next\n\n# title"));
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).toContain("<h1>title</h1>");
    expect(html).toContain("<code>code\n</code>");
  });

  test("オートリンクの行の後ろのインラインコードは保つ", () => {
    const md = "<https://example.com>\n`<Tab>`\n";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("複数行のリンク参照定義の直後のタグ 1 つだけの行も、HTML ブロックの始まりとして扱う", () => {
    const html = renderWithMarkdownIt(sanitizeMarkdown("[ref]:\n  destination\n<br>\n`<Tab>`\n"));
    expect(html).not.toMatch(/<tab\b/i);
  });

  test("リスト項目の本文より深く字下げしたフェンスを、途中で閉じない", () => {
    const html = renderWithMarkdownIt(sanitizeMarkdown("- item\n   ~~~\n  code\n   ~~~\n\n# title"));
    expect(html).toContain("<code>code\n</code>");
    expect(html).toContain("<h1>title</h1>");
  });

  test("終わったリストの後ろの字下げフェンスを、リスト項目の中と見ない", () => {
    const html = renderWithMarkdownIt(sanitizeMarkdown("- item\n\nparagraph\n  ~~~\ncode\n  ~~~\n# title"));
    expect(html).toContain("<code>code\n</code>");
    expect(html).toContain("<h1>title</h1>");
  });

  test("リスト項目の中の 2 つ目の段落に続くフェンスを、リストの外へ出さない", () => {
    const html = renderWithMarkdownIt(sanitizeMarkdown("- item\n\n  paragraph\n   ~~~\n  code\n   ~~~\n# title"));
    expect(html).toMatch(/<li>[\s\S]*<code>code\n<\/code>[\s\S]*<\/li>/);
    expect(html).toContain("<h1>title</h1>");
  });

  test.each([
    "  ~~~\ncode\n  ~~~\n",
    "- item\n  ~~~js\n  code\n    ~~~\n",
  ])("字下げフェンスの多い文書でも、行数に比例した時間で終わる: %j", (unit) => {
    const time = (count: number) => {
      const md = unit.repeat(count);
      const started = performance.now();
      sanitizeMarkdown(md);
      return performance.now() - started;
    };
    time(500); // 暖機
    const small = time(2000);
    const large = time(8000);
    // 4 倍の入力。2 乗なら 16 倍になる
    expect(large).toBeLessThan(Math.max(small, 5) * 10);
  });

  test("読み方が分かれる字下げフェンスは、行頭へ寄せて中身を保つ", () => {
    expect(sanitizeMarkdown("  ~~~text\n  a <b>\nb\n~~~\n")).toBe("~~~text\na <b>\nb\n~~~\n");
  });

  test("リスト項目の中のフェンスの直後の項目を、リストの外へ出さない", () => {
    const html = renderWithMarkdownIt(preserveBlankLines(sanitizeMarkdown("- item\n\n  ~~~\n  code\n  ~~~\n- b")));
    expect(html.match(/<li>/g)).toHaveLength(2);
  });

  test("閉じていない数式の直後のフェンスを、閉じフェンスとつなげない", () => {
    expect(sanitizeMarkdown("$$\nx\n```js\ny\n```")).toBe("```math\nx\n```\n```js\ny\n```");
  });

  test("リスト項目の中のフェンスの中身をサニタイズしない", () => {
    const md = "- item\n\n  ```html\n  <div>a</div>\n  ```\n";
    expect(preserveBlankLines(sanitizeMarkdown(md))).toBe(md);
  });

  test.each([
    "<hr>\n~~~\n<img src=x onerror=alert(1)>\n~~~",
    "<hr>\n```\n<img src=x onerror=alert(1)>",
    "<hr>\n```\n<img src=x onerror=alert(1)>\n```",
    "- <kbd>a</kbd>\n  ```\n  <img src=x onerror=alert(1)>\n  ```",
  ])("タグのある行の直後のフェンスは、空行で HTML ブロックから切り離す: %j", (md) => {
    const result = sanitizeMarkdown(md);
    const fenceAt = result.search(/^ *(```|~~~)/m);
    expect(result.slice(0, fenceAt)).toMatch(/\n\n$/);
  });

  test("タグの無い行の直後のフェンスには、空行を足さない", () => {
    const md = "text a < b\n```\ncode\n```\n";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("書式の崩れた閉じタグを、閉じタグとして数えない", () => {
    expect(sanitizeMarkdown("<title>abc</title:foo> tail")).toContain("tail");
  });

  test("中身ごと捨てられる要素は、対応する閉じタグが無くても後ろの文章を消さない", () => {
    expect(sanitizeMarkdown("<video> を使う。例: <video>x</video> 後ろの文章")).toContain("後ろの文章");
    expect(sanitizeMarkdown("<svg> 本文 <!-- </svg> --> 後ろ")).toContain("後ろ");
    const kept = sanitizeMarkdown("<svg onload=alert(1)>x</svg> 後ろ");
    expect(kept).not.toMatch(/<svg/);
    expect(kept).toContain("後ろ");
  });

  test("退避の目印と同じ文字が本文にあっても、別の文字に変えない", () => {
    const md = "a \uE000G\uE000 b \uE000IC0\uE000 c \uE001 d < e";
    expect(sanitizeMarkdown(md)).toBe(md);
  });

  test("コードの中の $$ を数式へ変えない", () => {
    const md = "~~~\n$$\nx\n$$\n~~~\n";
    expect(sanitizeMarkdown(md)).toBe(md);
    const nested = "````md\n$$\nx\n$$\n````\n";
    expect(sanitizeMarkdown(nested)).toBe(nested);
  });

  test("~~~ の中の ``` で、後ろの数式の判定がずれない", () => {
    expect(sanitizeMarkdown("~~~\n```\n~~~\n\n$$\nz\n$$")).toBe("~~~\n```\n~~~\n\n```math\nz\n```");
  });
});
