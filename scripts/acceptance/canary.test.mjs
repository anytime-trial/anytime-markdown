import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  buildSandbox,
  checkStageTransitions,
  cleanupSandbox,
  deriveIssueStage,
  evaluateTick,
  findErrorLines,
  LOOP_LABELS,
  matchLoopFiles,
  readIssueStages,
  runCanary,
  runTick,
  sandboxEnv,
  scanLeftoverProcesses,
} from "./canary.mjs";

const TMP_DIRS = [];
function mkTmpDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TMP_DIRS.push(dir);
  return dir;
}
process.on("exit", () => {
  for (const dir of TMP_DIRS) fs.rmSync(dir, { recursive: true, force: true });
});

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** loop パスに触れるコミットを 1 つ持つ最小リポジトリを作る（runCanary の listChangedFiles が読む対象）。 */
function makeRepoWithLoopChange({ loop = true } = {}) {
  const repo = mkTmpDir("canary-repo-");
  git(["init", "-b", "main"], repo);
  git(["config", "user.email", "t@local"], repo);
  git(["config", "user.name", "t"], repo);
  fs.writeFileSync(path.join(repo, "README.md"), "base\n");
  git(["add", "."], repo);
  git(["commit", "-m", "base"], repo);
  const target = loop ? ".claude/skills/anytime-loop-start/SKILL.md" : "docs/other.md";
  const abs = path.join(repo, target);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, "changed\n");
  git(["add", "."], repo);
  git(["commit", "-m", "change"], repo);
  return repo;
}

function writeShim(script) {
  const dir = mkTmpDir("canary-shim-");
  const bin = path.join(dir, "claude-shim.sh");
  fs.writeFileSync(
    bin,
    `#!/bin/bash
if [ "$1" = "--version" ]; then echo "shim 1.0"; exit 0; fi
${script}
`,
  );
  fs.chmodSync(bin, 0o755);
  return bin;
}

// tick の代役。PATH 先頭の偽 gh で着手宣言（in-progress の付与とコメント）を行う
const TICK_OK = `gh issue edit 1 --add-label in-progress --remove-label needs-human || exit 1
gh issue comment 1 --body "着手: canary shim" || exit 1
echo "[INFO] tick ok"
exit 0`;

const SMALL_CONFIG = {
  loopPaths: [".claude/skills/anytime-loop-start/", ".claude/skills/anytime-loop-stop/"],
  maxTicks: 2,
  model: "haiku",
  tickTimeoutMs: 15000,
  vsix: { targets: [], stageTimeoutMs: 1000 },
};

// --- 純ロジック ---

test("matchLoopFiles: 末尾スラッシュは prefix・それ以外は完全一致", () => {
  const patterns = [".claude/skills/anytime-loop-start/", "scripts/one-file.mjs"];
  assert.deepEqual(
    matchLoopFiles(
      [".claude/skills/anytime-loop-start/SKILL.md", "scripts/one-file.mjs", "scripts/one-file.mjs.bak", "src/app.ts"],
      patterns,
    ),
    [".claude/skills/anytime-loop-start/SKILL.md", "scripts/one-file.mjs"],
  );
});

test("deriveIssueStage: ラベルの組から段階を導く", () => {
  assert.equal(deriveIssueStage(["agent"]), "queued");
  assert.equal(deriveIssueStage(["agent", "priority:high"]), "queued");
  assert.equal(deriveIssueStage(["agent", "in-progress"]), "in_progress");
  assert.equal(deriveIssueStage(["in-progress", "needs-human"]), "returned");
  // 人が回答して agent を付け直した直後（needs-human が残る）は、返却ではなく再開待ち
  assert.equal(deriveIssueStage(["agent", "in-progress", "needs-human"]), "in_progress");
  assert.equal(deriveIssueStage(["bug"]), null);
  assert.equal(deriveIssueStage([]), null);
});

test("checkStageTransitions: 前進と同値継続は ok・逆行と未知の段階は fail", () => {
  assert.equal(checkStageTransitions(["queued", "in_progress", "in_progress", "returned"]).ok, true);
  assert.equal(checkStageTransitions(["in_progress", "queued"]).ok, false);
  assert.equal(checkStageTransitions(["queued", "deleted"]).ok, false);
  assert.equal(checkStageTransitions([]).ok, true);
});

test("findErrorLines: [ERROR] とログ行頭 Error: を拾い、文中の error は拾わない", () => {
  const out = "[2026-07-19T00:00:00.000Z] [ERROR] boom\nError: crashed\nthis line mentions error politely\n[INFO] ok";
  assert.equal(findErrorLines(out).length, 2);
});

test("evaluateTick: exit 非 0 / timeout / ERROR ログを別チェック名で返す", () => {
  assert.deepEqual(evaluateTick({ index: 1, exitCode: 0, timedOut: false, spawnError: null, output: "[INFO] ok" }), []);
  assert.deepEqual(evaluateTick({ index: 2, exitCode: 1, timedOut: false, spawnError: null, output: "" }), ["canary:tick2:exit"]);
  assert.deepEqual(evaluateTick({ index: 3, exitCode: null, timedOut: true, spawnError: null, output: "" }), ["canary:tick3:timeout"]);
  assert.deepEqual(evaluateTick({ index: 4, exitCode: 0, timedOut: false, spawnError: null, output: "[ERROR] x" }), ["canary:tick4:error-log"]);
});

// --- sandbox と偽 gh ---

function gh(sandbox, args, input) {
  return execFileSync("gh", args, { encoding: "utf8", input, env: { ...process.env, ...sandboxEnv(sandbox) }, stdio: ["pipe", "pipe", "pipe"] });
}

test("buildSandbox: fixture の issue・ラベル・偽 gh が作られ、マーカーの置き場所が sandbox 内へ隔離される", () => {
  const sandbox = buildSandbox({ commit: "HEAD", skipWorkspace: true });
  try {
    assert.deepEqual(readIssueStages(sandbox.store), { "#1": "queued" });
    const env = sandboxEnv(sandbox);
    assert.equal(env.PATH.split(path.delimiter)[0], sandbox.binDir);
    assert.ok(env.ANYTIME_ISSUE_DELEGATIONS_DIR.startsWith(sandbox.dir));
    assert.match(gh(sandbox, ["--version"]), /fake/);
    assert.deepEqual(JSON.parse(gh(sandbox, ["label", "list", "--limit", "200", "--json", "name"])).map((l) => l.name), LOOP_LABELS);
  } finally {
    cleanupSandbox(sandbox);
  }
});

test("偽 gh: anytime-loop-start が使う形（走査・着手宣言・コメント・手離し）がストアへ反映される", () => {
  const sandbox = buildSandbox({ commit: "HEAD", skipWorkspace: true });
  try {
    assert.equal(JSON.parse(gh(sandbox, ["repo", "view", "--json", "nameWithOwner,hasIssuesEnabled"])).hasIssuesEnabled, true);
    const listed = JSON.parse(gh(sandbox, ["api", "repos/{owner}/{repo}/issues?state=open&labels=agent&per_page=100"]));
    assert.deepEqual(listed.map((i) => [i.number, i.author_association, i.labels.map((l) => l.name)]), [[1, "OWNER", ["agent"]]]);
    gh(sandbox, ["issue", "edit", "1", "--add-label", "in-progress", "--remove-label", "needs-human"]);
    assert.deepEqual(readIssueStages(sandbox.store), { "#1": "in_progress" });
    const bodyFile = path.join(sandbox.dir, "comment.md");
    fs.writeFileSync(bodyFile, "完了報告: `done` $HOME");
    gh(sandbox, ["issue", "comment", "1", "--body-file", bodyFile]);
    gh(sandbox, ["issue", "edit", "1", "--remove-label", "agent", "--add-label", "needs-human"]);
    assert.deepEqual(readIssueStages(sandbox.store), { "#1": "returned" });
    const view = JSON.parse(gh(sandbox, ["issue", "view", "1", "--json", "state,labels,comments"]));
    assert.equal(view.comments.at(-1).body, "完了報告: `done` $HOME");
    assert.equal(view.comments.at(-1).authorAssociation, "OWNER");
    // agent が外れた issue は走査に出ない
    assert.deepEqual(JSON.parse(gh(sandbox, ["api", "repos/{owner}/{repo}/issues?state=open&labels=agent"])), []);
  } finally {
    cleanupSandbox(sandbox);
  }
});

test("偽 gh: 未対応の呼び出しと、リポジトリに無いラベルの付与は失敗する（成功に見せない）", () => {
  const sandbox = buildSandbox({ commit: "HEAD", skipWorkspace: true });
  try {
    assert.throws(() => gh(sandbox, ["issue", "close", "1"]), /unsupported issue subcommand/);
    assert.throws(() => gh(sandbox, ["issue", "edit", "1", "--body", "x"]), /label flags only/);
    assert.throws(() => gh(sandbox, ["issue", "edit", "1", "--add-label", "nope"]), /not found/);
    assert.throws(() => gh(sandbox, ["pr", "list"]), /unsupported command/);
    assert.throws(() => gh(sandbox, ["api", "repos/o/r/issues/1", "--method", "PATCH"]), /GET only/);
    assert.deepEqual(readIssueStages(sandbox.store), { "#1": "queued" });
  } finally {
    cleanupSandbox(sandbox);
  }
});

// --- 一気通貫（shim・小型リポジトリ・実 worktree） ---

test("runCanary: ループ系変更なしなら applicable=false で tick を実行しない", async () => {
  const repo = makeRepoWithLoopChange({ loop: false });
  const r = await runCanary({ commit: "HEAD", root: repo, config: SMALL_CONFIG, claudeBin: "/nonexistent/claude" });
  assert.equal(r.applicable, false);
  assert.equal(r.verdict, "pass");
});

test("runCanary: claude CLI 不在は not_run（fail-open にしない）", async () => {
  const repo = makeRepoWithLoopChange();
  const r = await runCanary({ commit: "HEAD", root: repo, config: SMALL_CONFIG, claudeBin: "/nonexistent/claude" });
  assert.equal(r.applicable, true);
  assert.equal(r.verdict, "not_run");
  assert.match(r.notes, /not_run/);
});

test("runCanary: 正常 tick（段階 queued→in_progress）で pass し、report を書く", async () => {
  const repo = makeRepoWithLoopChange();
  const reportPath = path.join(mkTmpDir("canary-report-"), "canary-report.json");
  const r = await runCanary({ commit: "HEAD", root: repo, config: SMALL_CONFIG, claudeBin: writeShim(TICK_OK), reportPath });
  assert.equal(r.applicable, true);
  assert.equal(r.verdict, "pass");
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  assert.equal(report.verdict, "pass");
  assert.equal(report.ticks.length, 2);
  assert.equal(report.ticks[0].stages["#1"], "in_progress");
});

test("runCanary: ERROR ログ + exit 非 0 の tick は fail", async () => {
  const repo = makeRepoWithLoopChange();
  const shim = writeShim(`echo "[ERROR] boom"\nexit 1`);
  const reportPath = path.join(mkTmpDir("canary-report-"), "canary-report.json");
  const r = await runCanary({ commit: "HEAD", root: repo, config: SMALL_CONFIG, claudeBin: shim, reportPath });
  assert.equal(r.verdict, "fail");
  assert.ok(r.failedChecks.includes("canary:tick1:exit"));
  assert.ok(r.failedChecks.includes("canary:tick1:error-log"));
});

test("runCanary: 全 tick 正常終了でも issue が前進しなければ canary:no-progress で fail する", async () => {
  const repo = makeRepoWithLoopChange();
  const shim = writeShim(`echo "[INFO] quiet tick"\nexit 0`);
  const reportPath = path.join(mkTmpDir("canary-report-"), "canary-report.json");
  const r = await runCanary({ commit: "HEAD", root: repo, config: SMALL_CONFIG, claudeBin: shim, reportPath });
  assert.equal(r.verdict, "fail");
  assert.ok(r.failedChecks.includes("canary:no-progress"));
});

test("runCanary: 段階の逆行（in_progress→queued）を fail として検出する", async () => {
  const repo = makeRepoWithLoopChange();
  // tick1 で in-progress を付け、tick2 で外して逆行させる
  const shim = writeShim(`if gh issue view 1 --json labels --jq '.labels[].name' | grep -qx in-progress; then
  gh issue edit 1 --remove-label in-progress || exit 1
else
  gh issue edit 1 --add-label in-progress || exit 1
fi
exit 0`);
  const reportPath = path.join(mkTmpDir("canary-report-"), "canary-report.json");
  const r = await runCanary({ commit: "HEAD", root: repo, config: SMALL_CONFIG, claudeBin: shim, reportPath });
  assert.equal(r.verdict, "fail");
  assert.ok(r.failedChecks.some((c) => c.startsWith("canary:transition:#1")));
});

test("runCanary: setsid で切り離された残留プロセスを検出して掃討する", async () => {
  const repo = makeRepoWithLoopChange();
  const shim = writeShim(`setsid sleep 60 < /dev/null > /dev/null 2>&1 &\nexit 0`);
  const reportPath = path.join(mkTmpDir("canary-report-"), "canary-report.json");
  const config = { ...SMALL_CONFIG, maxTicks: 1 };
  const r = await runCanary({ commit: "HEAD", root: repo, config, claudeBin: shim, reportPath });
  assert.equal(r.verdict, "fail");
  assert.ok(r.failedChecks.some((c) => c.startsWith("canary:leftover-process:")));
  // 掃討済み: sandbox marker はもう /proc に居ない（sandbox dir は cleanup 済みのため marker で直接照合できないが、
  // report から sandbox を復元できないので「fail 検出 + kill 実行」の主効果は上の 2 assert で観測する）
});

test("runCanary: tick timeout は kill して fail 扱い（ハングは回帰シグナル）", async () => {
  const repo = makeRepoWithLoopChange();
  const shim = writeShim(`sleep 30\nexit 0`);
  const reportPath = path.join(mkTmpDir("canary-report-"), "canary-report.json");
  const config = { ...SMALL_CONFIG, maxTicks: 1, tickTimeoutMs: 1000 };
  const r = await runCanary({ commit: "HEAD", root: repo, config, claudeBin: shim, reportPath });
  assert.equal(r.verdict, "fail");
  assert.ok(r.failedChecks.includes("canary:tick1:timeout"));
});

// --- runTick 単体（プロセスグループ kill の実測） ---

test("runTick: timeout 時にプロセスグループごと SIGKILL され子孫が残らない", async () => {
  const sandbox = buildSandbox({ commit: "HEAD", skipWorkspace: true });
  try {
    const shim = writeShim(`sleep 30 &\nwait`);
    const t = await runTick({ sandbox, config: { ...SMALL_CONFIG, tickTimeoutMs: 800 }, index: 1, claudeBin: shim });
    assert.equal(t.timedOut, true);
    // グループ kill 後、sandbox marker を持つ生存プロセスは居ない
    const alive = scanLeftoverProcesses(sandbox.dir).filter((p) => p.state !== "Z");
    assert.deepEqual(alive, []);
  } finally {
    cleanupSandbox(sandbox);
  }
});
