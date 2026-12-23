// issue.mjs の起票の重複判定を固定する。gh は argv を記録する代役に差し替える。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { fileIssue } from "./issue.mjs";

/** gh の代役。list は --state が all のときだけ close 済みの issue を返す（実物の gh と同じ絞り込み）。 */
function writeGhShim({ closedTitle }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "issue-gh-"));
  const shim = path.join(dir, "gh");
  const calls = path.join(dir, "calls.jsonl");
  fs.writeFileSync(
    shim,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args.includes("-")) fs.readFileSync(0, "utf8");
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");
if (args[1] === "list") {
  const state = args[args.indexOf("--state") + 1];
  const rows = state === "all" ? [{ title: ${JSON.stringify(closedTitle)}, url: "https://github.com/o/r/issues/3" }] : [];
  process.stdout.write(JSON.stringify(rows)); process.exit(0);
}
if (args[1] === "create") { process.stdout.write("https://github.com/o/r/issues/9\\n"); process.exit(0); }
process.exit(1);
`,
    { mode: 0o755 },
  );
  const readCalls = () => fs.readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return { shim, readCalls };
}

test("fileIssue: 既定では close 済みの同名 issue も起票済みとして扱う", () => {
  const { shim, readCalls } = writeGhShim({ closedTitle: "T" });
  const res = fileIssue({ repo: "o/r", title: "T", body: "b", ghBin: shim });
  assert.equal(res.filed, false);
  assert.equal(res.reason, "already filed");
  assert.equal(readCalls().some((c) => c[1] === "create"), false);
});

test("fileIssue: dedupeState が open なら、close 済みの同名 issue があっても起票する（再発の追跡）", () => {
  const { shim, readCalls } = writeGhShim({ closedTitle: "T" });
  const res = fileIssue({ repo: "o/r", title: "T", body: "b", dedupeState: "open", ghBin: shim });
  assert.deepEqual(res, { filed: true, url: "https://github.com/o/r/issues/9" });
  const list = readCalls().find((c) => c[1] === "list");
  assert.equal(list[list.indexOf("--state") + 1], "open");
});

test("fileIssue: dedupeState が open / all 以外なら gh を呼ばずに skip する", () => {
  const { shim } = writeGhShim({ closedTitle: "T" });
  const res = fileIssue({ repo: "o/r", title: "T", body: "b", dedupeState: "closed; rm", ghBin: shim });
  assert.deepEqual(res, { filed: false, reason: "dedupe state invalid" });
});
