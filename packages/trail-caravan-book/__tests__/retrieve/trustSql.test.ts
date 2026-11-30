/**
 * trustSql.ts の SQL 式が trust.ts の写像と一致することを、実 DB で確かめる（FR-22）。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { edgeTrust, findingTrust, type Trust } from '../../src/retrieve/trust';
import {
  edgeTrustSql,
  findingTrustSql,
  resolveEntityTrusts,
  trustExclusionSql,
} from '../../src/retrieve/trustSql';

const NOW = '2026-11-30T00:00:00.000Z';
let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

function insertEntity(id: string, type = 'Concept'): void {
  handle.db.run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
        summary, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, ?, ?, ?, '[]', '[]', '{}', '', ?, ?, ?)`,
    [id, type, id, id, NOW, NOW, NOW],
  );
}

function insertReview(id: string, trust: Trust): void {
  insertEntity(`ent-${id}`, 'Review');
  handle.db.run(
    `INSERT INTO caravan_reviews
       (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at, trust)
     VALUES (?, 'session', ?, ?, 'code', 't', ?, ?, ?)`,
    [id, `ref-${id}`, `ent-${id}`, NOW, NOW, trust],
  );
}

function insertFinding(id: string, reviewId: string, extractedBy: string): void {
  insertEntity(`ent-${id}`, 'ReviewFinding');
  handle.db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_entity_id, finding_index, finding_text, recorded_at, extracted_by)
     VALUES (?, ?, ?, (SELECT COUNT(*) FROM caravan_review_findings WHERE review_id = ?), 'x', ?, ?)`,
    [id, reviewId, `ent-${id}`, reviewId, NOW, extractedBy],
  );
}

function insertEdge(id: string, sourceType: string, subject: string, object: string): void {
  handle.db.run(
    `INSERT INTO caravan_edges
       (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
     VALUES (?, ?, 'relates_to', ?, ?, ?, ?, 'ref')`,
    [id, subject, object, NOW, NOW, sourceType],
  );
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-trust-sql-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  for (const t of ['primary', 'agent', 'external'] as const) insertReview(`r-${t}`, t);
  for (const t of ['primary', 'agent', 'external'] as const) {
    for (const [suffix, by] of [['p', 'parser:review_doc'], ['l', 'llm:qwen'], ['a', 'agent:review'], ['e', '']]) {
      insertFinding(`f-${t}-${suffix}`, `r-${t}`, by);
    }
  }
  insertEntity('file-a', 'File');
  insertEntity('file-b', 'File');
  insertEntity('orphan', 'Concept');
  insertEntity('talk', 'Concept');
  insertEdge('e-code', 'code', 'file-a', 'file-b');
  insertEdge('e-bug', 'bug_history', 'file-a', 'file-b');
  insertEdge('e-conv', 'conversation', 'talk', 'file-b');
  insertEdge('e-spec', 'spec', 'talk', 'file-b');
  insertEdge('e-rev-agent', 'review', 'ent-f-agent-p', 'file-a');
  insertEdge('e-rev-ext', 'review', 'ent-f-external-p', 'talk');
  insertEdge('e-rev-review', 'review', 'ent-r-agent', 'file-b');
  insertEdge('e-rev-none', 'review', 'talk', 'file-b');
  insertEntity('stale', 'File');
  insertEdge('e-stale-code', 'code', 'stale', 'orphan');
  handle.db.run(`UPDATE caravan_edges SET valid_to = ? WHERE id = 'e-stale-code'`, [NOW]);
});

afterAll(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('findingTrustSql は findingTrust と一致する', () => {
  it('親レビューの区分 × 抽出経路の全組み合わせ', () => {
    const rows = handle.db.exec(
      `SELECT r.trust, rf.extracted_by, ${findingTrustSql('r', 'rf')}
         FROM caravan_review_findings rf JOIN caravan_reviews r ON r.id = rf.review_id`,
    )[0]?.values ?? [];
    expect(rows).toHaveLength(12);
    for (const [reviewT, by, sqlT] of rows) {
      expect([reviewT, by, sqlT]).toEqual([reviewT, by, findingTrust(reviewT as Trust, String(by))]);
    }
  });
});

describe('edgeTrustSql は edgeTrust と一致する', () => {
  it.each([
    ['e-code', 'code', null],
    ['e-bug', 'bug_history', null],
    ['e-conv', 'conversation', null],
    ['e-spec', 'spec', null],
    ['e-rev-agent', 'review', 'agent'],
    ['e-rev-ext', 'review', 'external'],
    ['e-rev-review', 'review', 'agent'],
    ['e-rev-none', 'review', null],
  ] as const)('%s', (id, sourceType, parent) => {
    const row = handle.db.exec(`SELECT ${edgeTrustSql('e')} FROM caravan_edges e WHERE e.id = ?`, [id])[0]
      ?.values[0];
    expect(row?.[0]).toBe(edgeTrust(sourceType, parent));
  });
});

describe('resolveEntityTrusts', () => {
  it('繋がる edge のうち最も強い区分、繋がらなければ external', () => {
    const map = resolveEntityTrusts(handle.db, ['file-a', 'talk', 'orphan', 'ent-f-external-p']);
    expect(map.get('file-a')).toBe('primary');
    expect(map.get('talk')).toBe('agent');
    expect(map.get('orphan')).toBe('external');
    expect(map.get('ent-f-external-p')).toBe('external');
  });

  it('失効した edge は数えない（他の取得経路と同じく valid_to IS NULL の edge だけ）', () => {
    const map = resolveEntityTrusts(handle.db, ['stale']);
    expect(map.get('stale')).toBe('external');
  });

  it('空の入力は空', () => {
    expect(resolveEntityTrusts(handle.db, []).size).toBe(0);
  });
});

describe('trustExclusionSql', () => {
  it('除外が無ければ条件を足さない', () => {
    expect(trustExclusionSql('x', undefined)).toEqual({ sql: '', params: [] });
    expect(trustExclusionSql('x', [])).toEqual({ sql: '', params: [] });
  });

  it('除外した区分の行が消える', () => {
    const { sql, params } = trustExclusionSql(edgeTrustSql('e'), ['agent', 'external', 'agent']);
    const ids = (handle.db.exec(`SELECT e.id FROM caravan_edges e WHERE 1 = 1${sql} ORDER BY e.id`, params)[0]
      ?.values ?? []).map((r) => r[0]);
    // 式は区分だけを見る（失効の判定は呼び出し側の WHERE）。失効した code の辺も primary として残る
    expect(ids).toEqual(['e-bug', 'e-code', 'e-stale-code']);
  });
});
