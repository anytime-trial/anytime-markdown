// anytime-reverse-spec の手順書に書いた sqlite3 クエリを、Trail DB の現行スキーマで実行する。
// 手順書の SQL はビルドにも型検査にも掛からず、列の撤去(repo_name → repo_id)に追従しないまま
// 出荷されたことがある。
// スキルの正本は別リポジトリ（anytime-agent）にあり、ここからは読めない。fixtures/reverse-spec-sql/ は SQL を持つ
// 手順書の写しで、スキルの側で SQL を変えたら写しも差し替える。

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const skillDir = join(repoRoot, 'scripts/fixtures/reverse-spec-sql');
const tablesPath = join(repoRoot, 'packages/trail-activity/src/domain/schema/tables.ts');

/** tables.ts の `export const <name> = \`...\`` から DDL を取り出す。時刻書式の GLOB は列の検証に関係しないため、何でも通す形に置き換える。 */
function readDdl(name) {
  const m = new RegExp(`export const ${name} = \`([^\`]+)\``).exec(readFileSync(tablesPath, 'utf8'));
  assert.ok(m, `${name} が tables.ts に無い`);
  const ddl = m[1].replace(/\$\{TS_GLOB_\w+\}/g, "'*'");
  assert.ok(!ddl.includes('${'), `${name} に展開できない埋め込みがある`);
  return ddl;
}

/** スキル配下の全 Markdown から `sqlite3 ... "<SELECT 文>"` の SQL を集める。 */
function collectQueries() {
  return readdirSync(skillDir, { recursive: true })
    .filter((f) => f.endsWith('.md'))
    .flatMap((f) =>
      [...readFileSync(join(skillDir, f), 'utf8').matchAll(/^sqlite3 .*"(SELECT [^"]+)"/gm)].map((m) => ({
        file: f,
        sql: m[1],
      })),
    );
}

test('手順書のコードグラフ取得 SQL は現行スキーマで動き、指定リポジトリの行だけを返す', () => {
  const queries = collectQueries().filter((q) => q.sql.includes('activity_current_code_graphs'));
  assert.ok(queries.length > 0, 'コードグラフを取得する SQL が見つからない');

  const db = new DatabaseSync(':memory:');
  db.exec(readDdl('CREATE_REPOS'));
  db.exec(readDdl('CREATE_CURRENT_CODE_GRAPHS'));
  const now = '2026-01-01T00:00:00.000Z';
  for (const [id, name] of [[1, 'target'], [2, 'other']]) {
    db.prepare('INSERT INTO activity_repos (repo_id, repo_name, created_at) VALUES (?, ?, ?)').run(id, name, now);
    db.prepare('INSERT INTO activity_current_code_graphs (repo_id, graph_json) VALUES (?, ?)').run(id, `{"repo":"${name}"}`);
  }

  for (const { file, sql } of queries) {
    const rows = db.prepare(sql.replaceAll('<repoName>', 'target')).all();
    assert.deepEqual(rows.map((r) => r.graph_json), ['{"repo":"target"}'], file);
  }
});
