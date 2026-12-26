// What: Marketplace への公開ジョブが、Trusted Publishing（GitHub Actions の OIDC）で認証する形を保っている。
//
// 公開ジョブは master への push でしか動かない。id-token 権限の付け忘れや PAT への逆戻りは
// リリース当日まで分からないので、ワークフローの記述をここで固定する。
//
// Why not js-yaml: root の直接依存に無い（daily-build-workflow.test.mjs と同じ理由）。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const ci = read(".github/workflows/ci.yml");

/** `jobs:` 直下のジョブを、名前 → 本文の行（コメント行を除く）の Map で返す */
function parseJobs(yamlText) {
  const lines = yamlText.split("\n");
  const jobs = new Map();
  let current;
  for (const line of lines.slice(lines.indexOf("jobs:") + 1)) {
    const name = /^ {2}([\w-]+):$/.exec(line)?.[1];
    if (name) {
      current = [];
      jobs.set(name, current);
    } else if (current && !/^\s*#/.test(line)) {
      current.push(line);
    }
  }
  return jobs;
}

const jobs = parseJobs(ci);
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
}

test("OIDC トークンを要求できるのは公開ジョブだけ", () => {
  const others = [...jobs].filter(([name]) => !name.startsWith("publish-"));
  assert.deepEqual(others.filter(([, body]) => body.some((l) => l.includes("id-token:"))).map(([n]) => n), []);
  assert.doesNotMatch(ci.slice(0, ci.indexOf("\njobs:")), /id-token:/);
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
