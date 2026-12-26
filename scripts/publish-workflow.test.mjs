// What: Marketplace への公開ジョブが、Trusted Publishing（GitHub Actions の OIDC）で認証する形を保っている。
//
// 公開ジョブは master への push でしか動かない。id-token 権限の付け忘れや PAT への逆戻りは
// リリース当日まで分からないので、ワークフローの記述をここで固定する。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parseWorkflowJobs } from "./lib/workflowJobs.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const ci = read(".github/workflows/ci.yml");

const jobs = parseWorkflowJobs(ci);
const publishJobs = [...jobs].filter(([name]) => name.startsWith("publish-"));
const extensionDirs = fs
  .readdirSync(path.join(root, "packages"))
  .filter((d) => fs.existsSync(path.join(root, "packages", d, "package.json")))
  .filter((d) => JSON.parse(read(`packages/${d}/package.json`)).publisher)
  .map((d) => `packages/${d}`);

test("Marketplace の拡張 1 つにつき、公開ジョブが 1 つある", () => {
  const published = publishJobs.map(([name, body]) => {
    const step = body.findIndex((l) => l.includes("- name: Publish to Marketplace"));
    assert.notEqual(step, -1, `${name} に公開のステップが無い`);
    return body.slice(step).find((l) => l.includes("working-directory:"))?.split(": ")[1];
  });
  assert.deepEqual(published.sort(), extensionDirs.sort());
});

for (const [name, body] of publishJobs) {
  test(`${name} は OIDC で公開する`, () => {
    assert.ok(body.includes("      id-token: write"), "permissions に id-token: write が無い");
    const commands = body.filter((l) => /\bpublish\b.*--packagePath/.test(l));
    assert.equal(commands.length, 1);
    assert.match(commands[0], / publish --oidc /);
  });

  test(`${name} は master への push だけで動き、environment を持たない`, () => {
    assert.ok(body.includes("    if: github.ref == 'refs/heads/master'"), "master 限定の if が無い");
    assert.ok(!body.some((l) => /^ {4}environment:/.test(l)), "environment を付けるなら Marketplace のポリシーも作り直す");
  });

  test(`${name} は第三者のアクションを使わない`, () => {
    const uses = body.flatMap((l) => /\buses: (\S+)/.exec(l)?.[1] ?? []);
    assert.deepEqual(uses.filter((u) => !u.startsWith("actions/")), []);
  });
}

test("OIDC トークンを要求できるのは公開ジョブだけ", () => {
  const others = [...jobs].filter(([name]) => !name.startsWith("publish-"));
  assert.deepEqual(others.filter(([, body]) => body.some((l) => /id-token:|write-all/.test(l))).map(([n]) => n), []);
  assert.doesNotMatch(ci.slice(0, ci.indexOf("\njobs:")), /id-token:|write-all/);
});

test("PAT を使わない", () => {
  assert.doesNotMatch(ci, /VSCE_PAT|--pat\b/);
});

test("vsce の版が、ワークフロー・ビルドスクリプト・リリース手順でそろっている", () => {
  const scriptDir = "scripts/vscode-extension";
  const files = [
    ".github/workflows/ci.yml",
    ".github/workflows/daily-build.yml",
    ".claude/skills/production-release/SKILL.md",
    ...fs.readdirSync(path.join(root, scriptDir)).filter((f) => /^build-.*\.sh$/.test(f)).map((f) => `${scriptDir}/${f}`),
  ];
  const versions = new Map(files.map((f) => [f, [...new Set(read(f).match(/@vscode\/vsce@[\d.]*\d/g) ?? [])]]));
  const expected = /VSCE_SPEC: "(.+)"/.exec(ci)?.[1];
  assert.ok(expected, "ci.yml に VSCE_SPEC が無い");
  for (const [file, found] of versions) assert.deepEqual(found, [expected], file);
});
