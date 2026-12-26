// 偽 gh が、tick の使う形（ページ送り・ラベルの変更履歴）に応えることを固定する。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-gh.mjs");

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-gh-"));
  const store = path.join(dir, "store.json");
  fs.writeFileSync(
    store,
    JSON.stringify({
      repo: "o/r",
      labels: ["agent", "in-progress", "needs-human"],
      issues: [{ number: 1, title: "t", body: "b", state: "OPEN", authorAssociation: "OWNER", labels: ["agent"], comments: [] }],
    }),
  );
  const gh = (...args) => spawnSync("node", [FAKE, ...args], { encoding: "utf8", env: { ...process.env, ACCEPTANCE_FAKE_GH_STORE: store } });
  return { gh };
}

test("fake-gh: api は --paginate を受け付ける", () => {
  const { gh } = setup();
  const res = gh("api", "--paginate", "repos/{owner}/{repo}/issues?state=open&labels=agent&per_page=100", "--jq", ".[].number");
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.trim(), "1");
});

test("fake-gh: ラベルの付け外しを events に残し、手離しの判定に使える", () => {
  const { gh } = setup();
  const before = new Date(Date.now() - 1000).toISOString();
  assert.equal(gh("issue", "edit", "1", "--remove-label", "agent", "--add-label", "needs-human").status, 0);
  const res = gh(
    "api", "--paginate", "repos/{owner}/{repo}/issues/1/events",
    "--jq", `.[] | select(.event == "unlabeled" and .label.name == "agent" and .created_at >= "${before}") | .created_at`,
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.trim().split("\n").filter(Boolean).length, 1);
  const labeled = gh("api", "repos/{owner}/{repo}/issues/1/events", "--jq", '[.[] | select(.event == "labeled") | .label.name] | join(",")');
  assert.equal(labeled.stdout.trim(), "needs-human");
});

test("fake-gh: 手離しをしていない issue の events に unlabeled は無い", () => {
  const { gh } = setup();
  const res = gh("api", "repos/{owner}/{repo}/issues/1/events", "--jq", "length");
  assert.equal(res.stdout.trim(), "0");
});
