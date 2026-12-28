import { fenceFor, mapOutsideFencedCode } from "@anytime-markdown/markdown-engine";

describe("保存時のコードフェンス", () => {
  test("コードブロックの前後をそれぞれまとめて変換する", () => {
    const code = "```text\ncode\n```\n";
    const transform = jest.fn((text: string) => text.toUpperCase());

    expect(mapOutsideFencedCode(`a\nb\n${code}c\nd`, transform)).toBe(`A\nB\n${code}C\nD`);
    expect(transform.mock.calls).toEqual([["a\nb\n"], ["c\nd"]]);
  });

  test("字下げや引用の接頭辞が一致するフェンスだけで閉じる", () => {
    const code = [
      "  ~~~~sh", "  ~~~", "  ````", " ~~~~", "   ~~~~", "  ~~~~ text", "  ~~~~~\t",
      "> > ```text", "> ```", "> >  ```", "> > code", "> > ```", "",
    ].join("\n");

    expect(mapOutsideFencedCode(`${code}outside`, (text) => `[${text}]`)).toBe(`${code}[outside]`);
  });

  test("接頭辞のないフェンスは空白三つまでの閉じフェンスを許す", () => {
    const code = "```\n    ```\n   ````\n";
    expect(mapOutsideFencedCode(`${code}outside`, (text) => `[${text}]`)).toBe(`${code}[outside]`);
  });

  test("情報文字列にバッククォートがある行は開始フェンスとみなさない", () => {
    const md = "  ```bad`info\ntext";
    expect(mapOutsideFencedCode(md, (text) => text.toUpperCase())).toBe("  ```BAD`INFO\nTEXT");
  });

  test("閉じていないフェンスは文書の末尾まで保護する", () => {
    const code = "> ~~~lang`tag\n> code\n~~~\ntext";
    expect(mapOutsideFencedCode(`start\n${code}`, (text) => text.toUpperCase())).toBe(`START\n${code}`);
  });

  test("変換しなければ混在した改行を含めて入力と一致する", () => {
    const md = "a\r\n> ```text\r\n> code\r> ```\nb\r";
    expect(mapOutsideFencedCode(md, (text) => text)).toBe(md);
    expect(mapOutsideFencedCode(md, (text) => text.toUpperCase())).toBe("A\r\n> ```text\r\n> code\r> ```\nB\r");
  });

  test.each([
    ["", "```"],
    ["`\n``", "```"],
    ["```\n``", "````"],
    ["``````\n```", "```````"],
    ["a`b``c`````", "``````"],
  ])("%j の最長のバッククォート列より長いフェンスを選ぶ", (content, expected) => {
    expect(fenceFor(content)).toBe(expected);
  });
});
