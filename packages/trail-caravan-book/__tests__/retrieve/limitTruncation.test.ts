/**
 * FR-21・FR-23 / AC-11（mcp-trail 要件定義書）: 上限を超える条件では、打ち切った件数を応答が示す。
 *
 * 取得関数の *Page 版は、上限で切る前の総件数（total）を返す。total が返した件数を上回れば、
 * truncationReasons が truncated_by_limit の理由を作る（呼び出し側は meta.incomplete に載せる）。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { getBugCausalityPage } from '../../src/retrieve/getBugCausality';
import { getBugHistory, getBugHistoryPage } from '../../src/retrieve/getBugHistory';
import { getReviewHistoryPage } from '../../src/retrieve/getReviewHistory';
import { listReviewTargetHintsPage } from '../../src/retrieve/listReviewTargetHints';
import { listUnaddressedReviewFindingsPage } from '../../src/retrieve/listUnaddressedReviewFindings';
import { truncationReasons } from '../../src/retrieve/incomplete';

const NOW = new Date().toISOString();
const FILE = 'packages/web-app/src/auth.ts';
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-limit-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  const db = handle.db;
  const insertEntity = (id: string, type: string) =>
    db.run(
      `INSERT INTO caravan_entities
         (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
          summary, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, ?, ?, ?, '[]', '[]', '{}', '', ?, ?, ?)`,
      [id, type, id, id, NOW, NOW, NOW],
    );
  insertEntity('rev1', 'Review');
  db.run(
    `INSERT INTO caravan_reviews
       (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at)
     VALUES ('r1', 'review_doc', 'test.md', 'rev1', 'code', 'test review', ?, ?)`,
    [NOW, NOW],
  );
  for (let i = 0; i < 3; i++) {
    insertEntity(`fnd${i}`, 'ReviewFinding');
    db.run(
      `INSERT INTO caravan_review_findings
         (id, review_id, finding_entity_id, finding_index, target_file_path, category, severity, finding_text, recorded_at)
       VALUES (?, 'r1', ?, ?, ?, 'security', 'error', 'x', ?)`,
      [`rf${i}`, `fnd${i}`, i, `packages/x/f${i}.ts`, NOW],
    );
    insertEntity(`bug${i}`, 'Bug');
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, bug_entity_id, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES (?, ?, ?, 'web-app', 'regression', 'auth crash', ?, ?, ?, 'test-repo')`,
      [`bf${i}`, `sha${i}`, `bug${i}`, JSON.stringify([FILE, `packages/web-app/src/other${i}.ts`]), NOW, NOW],
    );
  }
});

afterAll(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('*Page は上限で切る前の総件数を返す', () => {
  it('get_bug_history（条件なし・ファイル指定の両方）', () => {
    expect(getBugHistoryPage({ db: handle.db, limit: 2, logger })).toMatchObject({ total: 3 });
    expect(getBugHistoryPage({ db: handle.db, limit: 2, logger }).items).toHaveLength(2);
    expect(getBugHistoryPage({ db: handle.db, file_path: FILE, limit: 1, logger })).toMatchObject({ total: 3 });
  });

  it('既存の getBugHistory は従来どおり配列を返す', () => {
    expect(getBugHistory({ db: handle.db, limit: 2, logger })).toHaveLength(2);
  });

  it('list_unaddressed_review_findings', () => {
    const page = listUnaddressedReviewFindingsPage({ db: handle.db, limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it('get_review_history は指摘の行数で数える（上限も指摘の行に掛かるため）', () => {
    const page = getReviewHistoryPage({ db: handle.db, limit: 2 });
    expect(page.items[0].findings).toHaveLength(2);
    expect(page.returned).toBe(2);
    expect(page.total).toBe(3);
  });

  it('get_bug_causality', () => {
    const page = getBugCausalityPage(handle.db, { file_path: FILE, limit: 1 });
    expect(page.cards).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it('list_review_target_hints は候補の総数を返す', () => {
    const page = listReviewTargetHintsPage({ db: handle.db, limit: 1, logger });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBeGreaterThan(1);
    expect(page.total_is_lower_bound).toBeUndefined();
  });

  it('list_review_target_hints は経路ごとの上限で頭打ちになったら、総数が下限であることを示す', () => {
    for (let i = 0; i < 51; i++) {
      handle.db.run(
        `INSERT INTO caravan_code_facts (id, repo_name, file_path, fact_type, fact_value, recorded_at)
         VALUES (?, 'test-repo', ?, 'exports', 'x', ?)`,
        [`cf${i}`, `packages/many/f${i}.ts`, NOW],
      );
    }
    const page = listReviewTargetHintsPage({ db: handle.db, limit: 500, logger });
    expect(page.total_is_lower_bound).toBe(true);
    expect(truncationReasons('review_targets', page.items.length, page.total, { totalIsLowerBound: true })).toEqual([
      { kind: 'truncated_by_limit', unit: 'review_targets', returned: page.items.length, total: page.total, total_is_lower_bound: true },
    ]);
  });
});

describe('truncationReasons', () => {
  it('総件数が返した件数を上回れば truncated_by_limit を作る', () => {
    expect(truncationReasons('bug_fixes', 2, 3)).toEqual([
      { kind: 'truncated_by_limit', unit: 'bug_fixes', returned: 2, total: 3 },
    ]);
  });

  it('打ち切っていなければ空', () => {
    expect(truncationReasons('bug_fixes', 3, 3)).toEqual([]);
    expect(truncationReasons('bug_fixes', 0, 0)).toEqual([]);
  });
});
