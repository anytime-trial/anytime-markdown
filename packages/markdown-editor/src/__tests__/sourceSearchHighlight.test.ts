import { findTextMatches } from "../searchReplaceExtension";
import { sourceSearchHighlight } from "../utils/sourceSearchHighlight";

describe("findTextMatches", () => {
  it("returns UTF-16 offsets across lines without mutating the regex", () => {
    const regex = /cat/gi;
    regex.lastIndex = 4;
    expect(findTextMatches("🐈Cat\ncat", regex)).toEqual([{ from: 2, to: 5 }, { from: 6, to: 9 }]);
    expect(regex.lastIndex).toBe(4);
  });
  it("stops on empty matches and caps results", () => {
    expect(findTextMatches("abc", /a*/g)).toEqual([{ from: 0, to: 1 }]);
    expect(findTextMatches("a".repeat(10001), /a/g)).toHaveLength(10000);
    expect(findTextMatches("aa", /a/)).toHaveLength(2);
  });
});

describe("sourceSearchHighlight", () => {
  it("splits multiline matches and preserves empty lines", () => {
    expect(sourceSearchHighlight(["ab", "cd", ""], [{ from: 1, to: 4 }], 0)).toEqual([
      [{ text: "a", kind: "plain" }, { text: "b", kind: "current" }],
      [{ text: "c", kind: "current" }, { text: "d", kind: "plain" }],
      [{ text: "", kind: "plain" }],
    ]);
  });
  it("distinguishes adjacent matches and plain text", () => {
    expect(sourceSearchHighlight(["aabb!"], [{ from: 0, to: 2 }, { from: 2, to: 4 }], 1)).toEqual([
      [{ text: "aa", kind: "match" }, { text: "bb", kind: "current" }, { text: "!", kind: "plain" }],
    ]);
    expect(sourceSearchHighlight(["abc"], [], 0)).toEqual([[{ text: "abc", kind: "plain" }]]);
  });
});
