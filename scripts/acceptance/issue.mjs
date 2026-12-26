// 受入基盤から GitHub issue を起票する（flaky の再現調査・human 経路の受入確認）。
//
// 起票先は環境変数 ACCEPTANCE_ISSUE_REPO（owner/repo）で明示したときだけ有効にする。
// Why not: origin のリポジトリへ暗黙に起票しない。farm はテストやカナリアからも走り、
// 明示なしで公開リポジトリへ issue を作ると取り消せないため。
//
// ラベル `agent` は付けない。issue 駆動ループ（anytime-loop-start）が拾うのは、
// 人が `agent` を付けた issue だけにする。

import { spawnSync } from "node:child_process";

const GH_TIMEOUT_MS = 30000;

function log(level, msg) {
  console.log(`[${new Date().toISOString()}] [${level}] [issue] ${msg}`);
}

function runGh(ghBin, args, input) {
  const res = spawnSync(ghBin, args, { encoding: "utf8", input, timeout: GH_TIMEOUT_MS, killSignal: "SIGKILL" });
  if (res.error) return { ok: false, stdout: "", reason: res.error.message };
  if (res.status !== 0) return { ok: false, stdout: res.stdout ?? "", reason: (res.stderr ?? "").trim() || `exit ${res.status}` };
  return { ok: true, stdout: res.stdout ?? "", reason: "" };
}

/**
 * 同じ件名の issue を探す。件名の完全一致で判定する。state は "open"（open だけ）か "all"（close 済みも含む）。
 * 返り値: { ok, url }（url は見つかったときだけ）。検索の失敗は ok:false で返し、呼び出し側は起票しない。
 */
function findIssueByTitle({ repo, title, state, ghBin }) {
  const res = runGh(ghBin, [
    "issue", "list", "-R", repo, "--state", state, "--limit", "100",
    "--search", `${JSON.stringify(title)} in:title`, "--json", "title,url",
  ]);
  if (!res.ok) return { ok: false, reason: res.reason };
  let rows;
  try {
    rows = JSON.parse(res.stdout || "[]");
  } catch (e) {
    return { ok: false, reason: `issue list parse failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  const hit = Array.isArray(rows) ? rows.find((r) => r?.title === title) : undefined;
  return { ok: true, url: hit?.url };
}

/**
 * GitHub issue を起票する（外部への書き込み）。同じ件名の issue が既にあれば起票しない（冪等）。
 * dedupeState は重複判定の範囲。"all"（既定）は close 済みも起票済みと扱い、"open" は open だけを見る。
 * 件名が再発し得るもの（flaky の再現調査）は "open" にする。close 後の再発を新しい issue で追うためである。
 * 返り値: { filed: true, url } | { filed: false, reason, url? }
 * 起票先未設定・gh の失敗は filed:false で返し、例外にしない（受入判定を起票の失敗で壊さない）。
 */
export function fileIssue({ repo, title, body, dedupeState = "all", ghBin = process.env.ACCEPTANCE_GH_BIN ?? "gh" }) {
  if (!repo) {
    log("WARN", `ACCEPTANCE_ISSUE_REPO is not set — issue not filed (title: ${title})`);
    return { filed: false, reason: "issue repo unset" };
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    log("WARN", `ACCEPTANCE_ISSUE_REPO is not owner/repo — issue not filed: ${repo}`);
    return { filed: false, reason: "issue repo invalid" };
  }
  if (dedupeState !== "all" && dedupeState !== "open") {
    log("WARN", `dedupeState must be "all" or "open" — issue not filed (title: ${title})`);
    return { filed: false, reason: "dedupe state invalid" };
  }
  const existing = findIssueByTitle({ repo, title, state: dedupeState, ghBin });
  if (!existing.ok) {
    log("WARN", `issue search failed, skip filing (repo=${repo}, title=${title}): ${existing.reason}`);
    return { filed: false, reason: `search failed: ${existing.reason}` };
  }
  if (existing.url) {
    log("INFO", `issue already filed: ${existing.url}`);
    return { filed: false, reason: "already filed", url: existing.url };
  }
  // 本文は stdin で渡す（argv に載せると長さの上限に掛かり、ps にも全文が出る）
  const created = runGh(ghBin, ["issue", "create", "-R", repo, "--title", title, "--body-file", "-"], body);
  if (!created.ok) {
    log("WARN", `issue create failed (repo=${repo}, title=${title}): ${created.reason}`);
    return { filed: false, reason: `create failed: ${created.reason}` };
  }
  const url = created.stdout.trim().split("\n").pop() ?? "";
  log("INFO", `issue filed: ${url}`);
  return { filed: true, url };
}
