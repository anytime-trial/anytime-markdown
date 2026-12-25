import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(REPO_ROOT, '.claude/skills/resolve-issues/scripts/format-report.sh');

const SESSION_ID = "01234567-89ab-cdef-0123-456789abcdef";

function runReport(resolved, unresolved = [], skipped = [], prUrl, sessionId = SESSION_ID) {
  const dir = mkdtempSync(path.join(tmpdir(), 'format-report-'));
  try {
    const files = [
      ['r.json', resolved],
      ['u.json', unresolved],
      ['k.json', skipped],
    ].map(([name, data]) => {
      const p = path.join(dir, name);
      writeFileSync(p, JSON.stringify(data));
      return p;
    });
    return spawnSync('bash', [SCRIPT, ...files, ...(sessionId ? [sessionId] : []), ...(prUrl ? [prUrl] : [])], {
      encoding: 'utf8',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const item = (source, extra = {}) => ({
  source,
  rule: 'r',
  severity: 'high',
  file: 'a.ts',
  title: 't',
  ...extra,
});

/** サマリー行の全角括弧の中から「ラベル: 件数」を抜き出す。 */
function breakdown(stdout) {
  const line = stdout.split('\n').find((l) => l.startsWith('- 対象:'));
  assert.ok(line, 'サマリーの対象行が無い');
  const inner = /（(.*)）/.exec(line)?.[1] ?? '';
  const counts = {};
  for (const part of inner.split(',')) {
    const m = /^\s*(.+?):\s*(\d+)\s*$/.exec(part);
    if (m) counts[m[1]] = Number(m[2]);
  }
  return { line, counts };
}

test('内訳の合計が対象件数と一致する（どのソースも欠落しない）', () => {
  // fetch-github-issues.sh / fetch-sonar-issues.sh が実際に出す source をすべて含める。
  // 固定リストで数えていると、新しい source が「内訳 0」として黙って消える。
  const resolved = [
    item('github-issue'),
    item('dependabot'),
    item('security-alert'),
    item('code-scanning'),
    item('code-scanning'),
    item('sonarcloud'),
    item('sonarcloud-hotspot'),
  ];
  const res = runReport(resolved);
  assert.equal(res.status, 0, `exit ${res.status}\nstderr: ${res.stderr}`);

  const { counts } = breakdown(res.stdout);
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(sum, resolved.length, `内訳の和 ${sum} が対象 ${resolved.length} と一致しない`);
  assert.equal(counts['code-scanning'], 2, 'code-scanning が内訳に出ていない');
  assert.equal(counts['sonarcloud-hotspot'], 1, 'sonarcloud-hotspot が内訳に出ていない');
});

test('未知の source が増えても内訳に現れる', () => {
  const res = runReport([item('brand-new-scanner')]);
  const { counts } = breakdown(res.stdout);
  assert.equal(counts['brand-new-scanner'], 1, '未知の source が黙って落ちている');
});

test('resolved / unresolved / skipped を横断して数える', () => {
  const res = runReport([item('code-scanning')], [item('code-scanning')], [item('sonarcloud')]);
  const { counts } = breakdown(res.stdout);
  assert.equal(counts['code-scanning'], 2);
  assert.equal(counts['sonarcloud'], 1);
});

test('0 件でも log.md のブロックとして読める形で出る', () => {
  const res = runReport([]);
  assert.equal(res.status, 0, `exit ${res.status}\nstderr: ${res.stderr}`);
  // log.md の取り込みは「## 日時 判断ログ」の見出しと、その次のセッション ID の行でブロックを認識する。
  assert.match(res.stdout, /^## \d{4}-\d{2}-\d{2} \d{2}:\d{2} 判断ログ\n\nセッション ID: 01234567-89ab-cdef-0123-456789abcdef\n/);
  assert.match(res.stdout, /- 対象: 0 件/);
});

test('frontmatter と # / ## の見出しを本文に出さない（log.md のブロックを壊さない）', () => {
  const res = runReport([item('sonarcloud')], [item('sonarcloud')], [item('sonarcloud')], 'https://example.com/pr/1');
  assert.equal(res.status, 0, `exit ${res.status}\nstderr: ${res.stderr}`);
  assert.doesNotMatch(res.stdout, /^---$/m);
  const headings = res.stdout.split('\n').filter((l) => /^#{1,2} /.test(l));
  assert.equal(headings.length, 1, `ブロックの見出し以外に # / ## がある: ${headings.join(' | ')}`);
  assert.match(res.stdout, /- URL: https:\/\/example\.com\/pr\/1/);
});

test('セッション ID が無ければ失敗する（ID の無いブロックは取り込まれない）', () => {
  const res = runReport([], [], [], undefined, null);
  assert.notEqual(res.status, 0);
});

test('セッション ID が UUID の形でなければ失敗する（PR の URL やプレースホルダを取り違えて渡した場合）', () => {
  // log.md の取り込みは UUID でない行のブロックを読まない。追記のみの log.md に壊れたブロックを残さない。
  for (const bad of ['https://example.com/pr/1', '<セッション ID>', 'sid']) {
    const res = runReport([], [], [], undefined, bad);
    assert.notEqual(res.status, 0, `"${bad}" を受け入れた`);
    assert.equal(res.stdout, '', `"${bad}" で本文を出力した`);
  }
});
