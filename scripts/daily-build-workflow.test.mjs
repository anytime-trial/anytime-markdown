// What: Daily Build Check の build ジョブは、e2e 込みの所要時間に対して timeout-minutes が足りている。
//
// 2026-10-03〜10-06 の master 実行は、e2e 前の工程（VSIX 5 本のビルドなど）約 12 分 + e2e 約 19 分で
// 当時の 30 分に当たり、e2e 途中で cancel された。cancel は `notify-on-failure` の `if: failure()` に
// 掛からず Issue にも残らないため、上限は実測の合計に 1.4 倍以上の余裕を持たせて固定する。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parseWorkflowJobs } from "./lib/workflowJobs.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const workflowPath = path.join(here, "..", ".github", "workflows", "daily-build.yml");

const build = parseWorkflowJobs(fs.readFileSync(workflowPath, "utf8")).get("build") ?? [];
const timeoutLine = build.find((l) => /^ {4}timeout-minutes:/.test(l));
const timeoutMinutes = Number(timeoutLine?.split(":")[1]);

/**
 * 実測（2026-10-03 run 37159523817）: e2e 開始まで 12 分、e2e 本体 19 分。
 * CI は retries: 2 / workers: 1 のため失敗テストが増えると e2e は伸びる。
 * upgrade: この下限を 2 回以上上げることになったら、e2e ステップ単位の timeout-minutes を設けて伸びを Issue に残す。
 */
const MEASURED_MINUTES = 12 + 19;

test("build ジョブに e2e ステップがある（timeout の前提）", () => {
  assert.ok(build.some((l) => /^ {6}- name: Run e2e tests$/.test(l)), "Run e2e tests が build ジョブに無い");
});

test("build ジョブの timeout-minutes は実測合計の 1.4 倍以上", () => {
  assert.ok(Number.isFinite(timeoutMinutes), "build ジョブに timeout-minutes が無い");
  assert.ok(
    timeoutMinutes >= Math.ceil(MEASURED_MINUTES * 1.4),
    `timeout-minutes=${timeoutMinutes} は実測 ${MEASURED_MINUTES} 分に対して余裕が無い`,
  );
});

// What: sonarcloud ジョブは、coverage-remaining より前に vscode-common をビルドする。
//
// coverage-remaining が走らせる vscode-markdown-extension / vscode-graph-extension のテストは
// libs/vscode-common の out/（Git の管理外）を読む。ci.yml には先行のビルドがあるが、このジョブには
// 無かったため、2026-12-26 から "Cannot find module '@anytime-trial/vscode-common'" で落ち続けた。
test("sonarcloud ジョブは coverage-remaining の前に vscode-common をビルドする", () => {
  const sonarcloud = parseWorkflowJobs(fs.readFileSync(workflowPath, "utf8")).get("sonarcloud") ?? [];
  const buildAt = sonarcloud.findIndex((l) => /^ {8}working-directory: libs\/vscode-common$/.test(l));
  const coverageAt = sonarcloud.findIndex((l) => /^ {8}uses: \.\/\.github\/actions\/coverage-remaining$/.test(l));
  assert.ok(coverageAt >= 0, "coverage-remaining が sonarcloud ジョブに無い");
  assert.ok(buildAt >= 0 && buildAt < coverageAt, "vscode-common のビルドが coverage-remaining より前に無い");
});
