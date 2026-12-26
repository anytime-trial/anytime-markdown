// gray-matter は `---js` の frontmatter を eval するため、直接の import を禁止する。
// JavaScript を無効にした parseMatter（@anytime-markdown/markdown-catalog）を使う。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ALLOWED = new Set(["libs/markdown-catalog/src/parseMatter.ts"]);

test("gray-matter を import するのは parseMatter.ts だけである", () => {
  const files = execFileSync(
    "git",
    ["grep", "-lE", "(from|require\\(|import\\() *['\"]gray-matter['\"]", "--", "packages", "libs", ":!*.test.ts", ":!*.md"],
    { cwd: ROOT, encoding: "utf8" },
  )
    .split("\n")
    .filter(Boolean);
  // 検索式が壊れて 0 件になった場合も検知するため、許可リストとの完全一致で比べる
  assert.deepEqual(files, [...ALLOWED]);
});
