#!/usr/bin/env node
// 受入カナリア用の偽 gh（scripts/acceptance/canary.mjs が sandbox の PATH 先頭へ置く）。
//
// issue ストアは環境変数 ACCEPTANCE_FAKE_GH_STORE が指す JSON ファイル 1 つで、GitHub には一切触れない。
// 対応するのは anytime-loop-start が使う形だけで、それ以外は exit 1 にする
// （未対応の呼び出しを成功に見せると、スキルの変更で壊れた経路をカナリアが見逃すため）。
//
// events（ラベルの変更履歴）は edit のたびに issue へ積む。
// ストアの形: { repo, labels: string[], issues: [{ number, title, body, state: "OPEN"|"CLOSED",
//   authorAssociation, labels: string[], comments: [{ author, authorAssociation, body, createdAt }] }] }

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const STORE_PATH = process.env.ACCEPTANCE_FAKE_GH_STORE ?? "";
const BOOLEAN_FLAGS = new Set(["--comments", "--force", "--web", "--paginate"]);

function fail(msg) {
  process.stderr.write(`[${new Date().toISOString()}] [ERROR] fake-gh: ${msg}\n`);
  process.exit(1);
}

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
  } catch (e) {
    return fail(`store read failed (${STORE_PATH}): ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** tick と子セッションが並行に書くため、同一ディレクトリの tmp → rename で置き換える。 */
function writeStore(store) {
  const tmp = path.join(path.dirname(STORE_PATH), `.${path.basename(STORE_PATH)}.tmp-${process.pid}`);
  fs.writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`);
  fs.renameSync(tmp, STORE_PATH);
}

/** argv を位置引数とフラグへ分ける。同じフラグの繰り返しは配列に積む。 */
function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith("-") || a === "-") {
      positional.push(a);
      continue;
    }
    if (BOOLEAN_FLAGS.has(a)) {
      flags[a] = [true];
      continue;
    }
    const eq = a.indexOf("=");
    const key = eq > 0 ? a.slice(0, eq) : a;
    const value = eq > 0 ? a.slice(eq + 1) : argv[(i += 1)];
    if (value === undefined) fail(`flag needs a value: ${a}`);
    (flags[key] ??= []).push(value);
  }
  return { positional, flags };
}

const last = (flags, ...keys) => keys.flatMap((k) => flags[k] ?? []).pop();
const labelList = (flags, key) => (flags[key] ?? []).flatMap((v) => String(v).split(",")).map((s) => s.trim()).filter(Boolean);

/** JSON を出力する。--jq / -q があれば実物の jq へ通す（gh の --jq は文字列を引用符なしで出すので -r）。 */
function output(data, flags) {
  const jq = last(flags, "--jq", "-q");
  const json = JSON.stringify(data);
  if (!jq) {
    process.stdout.write(`${json}\n`);
    return;
  }
  const res = spawnSync("jq", ["-r", jq], { input: json, encoding: "utf8" });
  if (res.error || res.status !== 0) {
    fail(`jq failed (${jq}): ${res.error ? res.error.message : (res.stderr ?? "").trim()}`);
  }
  process.stdout.write(res.stdout);
}

function findIssue(store, raw) {
  const number = Number(String(raw ?? "").replace(/^#/, ""));
  const issue = store.issues.find((i) => i.number === number);
  if (!issue) fail(`issue not found: ${raw}`);
  return issue;
}

const toViewShape = (i) => ({
  number: i.number,
  title: i.title,
  body: i.body,
  state: i.state,
  author: { login: "canary" },
  labels: i.labels.map((name) => ({ name })),
  comments: i.comments.map((c) => ({
    author: { login: c.author },
    authorAssociation: c.authorAssociation,
    body: c.body,
    createdAt: c.createdAt,
  })),
});

const toRestShape = (i) => ({
  number: i.number,
  title: i.title,
  body: i.body,
  state: i.state.toLowerCase(),
  author_association: i.authorAssociation,
  labels: i.labels.map((name) => ({ name })),
  comments: i.comments.length,
});

function cmdApi(store, { positional, flags }) {
  const endpoint = positional[0] ?? "";
  if (last(flags, "--method", "-X") && last(flags, "--method", "-X") !== "GET") fail("api supports GET only");
  // ラベルの変更履歴（tick は「agent が外された記録」で正常な手離しを判定する）
  const ev = /^\/?repos\/[^/]+\/[^/]+\/issues\/(\d+)\/events(?:\?.*)?$/.exec(endpoint);
  if (ev) return output(findIssue(store, ev[1]).events ?? [], flags);
  const m = /^\/?repos\/[^/]+\/[^/]+\/issues(?:\/(\d+))?(?:\?(.*))?$/.exec(endpoint);
  if (!m) fail(`unsupported api endpoint: ${endpoint}`);
  if (m[1]) return output(toRestShape(findIssue(store, m[1])), flags);
  const params = new URLSearchParams(m[2] ?? "");
  const state = params.get("state") ?? "open";
  const wanted = (params.get("labels") ?? "").split(",").filter(Boolean);
  const rows = store.issues
    .filter((i) => state === "all" || i.state.toLowerCase() === state)
    .filter((i) => wanted.every((l) => i.labels.includes(l)));
  return output(rows.map(toRestShape), flags);
}

function cmdIssue(store, sub, { positional, flags }) {
  if (sub === "list") {
    const state = (last(flags, "--state", "-s") ?? "open").toLowerCase();
    const wanted = labelList(flags, "--label").concat(labelList(flags, "-l"));
    const rows = store.issues
      .filter((i) => state === "all" || i.state.toLowerCase() === state)
      .filter((i) => wanted.every((l) => i.labels.includes(l)));
    return output(rows.map(toViewShape), flags);
  }
  const issue = findIssue(store, positional[0]);
  if (sub === "view") return output(toViewShape(issue), flags);
  if (sub === "edit") {
    const add = labelList(flags, "--add-label");
    const remove = labelList(flags, "--remove-label");
    const other = Object.keys(flags).filter((k) => k !== "--add-label" && k !== "--remove-label");
    if (other.length > 0 || add.length + remove.length === 0) fail(`issue edit supports label flags only: ${other.join(" ")}`);
    const unknown = add.filter((l) => !store.labels.includes(l));
    // 実物の gh はリポジトリに無いラベルの付与を失敗させる
    if (unknown.length > 0) fail(`'${unknown.join(", ")}' not found`);
    const now = new Date().toISOString();
    const events = (issue.events ??= []);
    for (const name of remove.filter((l) => issue.labels.includes(l))) events.push({ event: "unlabeled", label: { name }, created_at: now });
    for (const name of add.filter((l) => !issue.labels.includes(l))) events.push({ event: "labeled", label: { name }, created_at: now });
    issue.labels = [...new Set([...issue.labels.filter((l) => !remove.includes(l)), ...add])];
    writeStore(store);
    process.stdout.write(`https://github.com/${store.repo}/issues/${issue.number}\n`);
    return undefined;
  }
  if (sub === "comment") {
    const file = last(flags, "--body-file", "-F");
    let body = last(flags, "--body", "-b");
    if (file !== undefined) body = fs.readFileSync(file === "-" ? 0 : file, "utf8");
    if (!body) fail("issue comment needs --body or --body-file");
    issue.comments.push({ author: "canary", authorAssociation: "OWNER", body, createdAt: new Date().toISOString() });
    writeStore(store);
    process.stdout.write(`https://github.com/${store.repo}/issues/${issue.number}#issuecomment-${issue.comments.length}\n`);
    return undefined;
  }
  return fail(`unsupported issue subcommand: ${sub}`);
}

function main() {
  const [group, sub, ...rest] = process.argv.slice(2);
  if (group === "--version") {
    process.stdout.write("gh version 0.0.0 (acceptance canary fake)\n");
    return;
  }
  if (!STORE_PATH) fail("ACCEPTANCE_FAKE_GH_STORE is not set");
  const store = readStore();
  if (group === "api") return void cmdApi(store, parseArgs([sub, ...rest].filter((a) => a !== undefined)));
  const parsed = parseArgs(rest);
  if (group === "repo" && sub === "view") {
    return void output({ nameWithOwner: store.repo, hasIssuesEnabled: true, visibility: "PRIVATE" }, parsed.flags);
  }
  if (group === "label" && sub === "list") return void output(store.labels.map((name) => ({ name })), parsed.flags);
  if (group === "label" && sub === "create") {
    const name = parsed.positional[0];
    if (!name) fail("label create needs a name");
    if (!store.labels.includes(name)) {
      store.labels.push(name);
      writeStore(store);
    }
    return;
  }
  if (group === "issue") return void cmdIssue(store, sub, parsed);
  fail(`unsupported command: ${[group, sub].filter(Boolean).join(" ")}`);
}

main();
