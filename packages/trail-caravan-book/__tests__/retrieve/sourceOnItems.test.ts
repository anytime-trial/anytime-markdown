/**
 * FR-20 / AC-09（mcp-trail 要件定義書）: R2 の全ツールの応答で、各項目に出典識別子がある。
 *
 * 形は "<種別>:<ID>"。集約した項目は構成要素の出典を sources に並べる（2026-11-29、doctrine judgment 133）。
 * 計画文脈（getPlanContext.test.ts）と検索（shapeSearchResponse.test.ts）は各テストで確かめている。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { getBugCausality } from '../../src/retrieve/getBugCausality';
import { getBugHistory } from '../../src/retrieve/getBugHistory';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';
import { listRecurringBugs } from '../../src/retrieve/listRecurringBugs';
import { listReviewTargetHints } from '../../src/retrieve/listReviewTargetHints';
import { listUnaddressedReviewFindings } from '../../src/retrieve/listUnaddressedReviewFindings';

const NOW = new Date().toISOString();
const FILE = 'packages/web-app/src/auth.ts';
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-source-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  const db = handle.db;
  const insertEntity = (id: string, type: string, name: string) =>
    db.run(
      `INSERT INTO caravan_entities
         (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
          summary, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, ?, ?, ?, '[]', '[]', '{}', '', ?, ?, ?)`,
      [id, type, name, name, NOW, NOW, NOW],
    );
  insertEntity('rev1', 'Review', 'review');
  insertEntity('fnd1', 'ReviewFinding', 'finding');
  db.run(
    `INSERT INTO caravan_reviews
       (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at)
     VALUES ('r1', 'review_doc', 'test.md', 'rev1', 'code', 'test review', ?, ?)`,
    [NOW, NOW],
  );
  db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_entity_id, finding_index, target_file_path, category, severity, finding_text, recorded_at)
     VALUES ('rf1', 'r1', 'fnd1', 0, ?, 'security', 'error', 'null セッションの検証が無い', ?)`,
    [FILE, NOW],
  );
  for (const [id, sha] of [['bf1', 'sha1'], ['bf2', 'sha2']] as const) {
    insertEntity(`bug-${id}`, 'Bug', `bug ${id}`);
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, bug_entity_id, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES (?, ?, ?, 'web-app', 'regression', 'auth crash', ?, ?, ?, 'test-repo')`,
      [id, sha, `bug-${id}`, JSON.stringify([FILE]), NOW, NOW],
    );
  }
});

afterAll(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('R2 の各項目に出典がある（AC-09）', () => {
  it('get_bug_history: 修正コミット', () => {
    const entries = getBugHistory({ db: handle.db, logger });
    expect(entries.map((e) => e.source).sort()).toEqual(['commit:sha1', 'commit:sha2']);
  });

  it('get_review_history: レビューと、その中の各指摘', () => {
    const [review] = getReviewHistory({ db: handle.db });
    expect(review.source).toBe('review:r1');
    expect(review.findings.map((f) => f.source)).toEqual(['finding:rf1']);
  });

  it('list_unaddressed_review_findings: 指摘', () => {
    expect(listUnaddressedReviewFindings({ db: handle.db }).map((f) => f.source)).toEqual(['finding:rf1']);
  });

  it('list_recurring_bugs: グループは構成する修正コミットを sources に並べ、各修正にも出典がある', () => {
    const [group] = listRecurringBugs({ db: handle.db, package: 'web-app', logger });
    expect([...group.sources].sort()).toEqual(['commit:sha1', 'commit:sha2']);
    expect(group.sources_omitted).toBeUndefined();
    expect(group.bugs.every((b) => b.source.startsWith('commit:'))).toBe(true);
  });

  it('list_review_target_hints: 候補に挙げた根拠（直近の regression 修正）を sources に並べる', () => {
    const hint = listReviewTargetHints({ db: handle.db, logger }).find((h) => h.target_ref === FILE);
    expect(hint?.reason).toBe('regression fix in last 30 days');
    expect([...(hint?.sources ?? [])].sort()).toEqual(['commit:sha1', 'commit:sha2']);
  });

  it('list_review_target_hints: 同じファイルが別の理由でも挙がったら、先に挙がった理由の出典だけを残す', () => {
    handle.db.run(
      `INSERT INTO caravan_code_facts (id, repo_name, file_path, fact_type, fact_value, commit_sha, recorded_at)
       VALUES ('cf-auth', 'test-repo', ?, 'exports', 'x', 'sha-code', ?)`,
      [FILE, NOW],
    );
    const hint = listReviewTargetHints({ db: handle.db, logger }).find((h) => h.target_ref === FILE);
    expect(hint?.reason).toBe('regression fix in last 30 days');
    expect(hint?.sources).not.toContain('commit:sha-code');
  });

  it('get_bug_causality: カードは修正コミット', () => {
    const { cards } = getBugCausality(handle.db, { commit_sha: 'sha1' });
    expect(cards.map((c) => c.source)).toEqual(['commit:sha1']);
  });
});
