/**
 * AC-10（mcp-trail 要件定義書）: R2 の全項目に信頼区分が付き、除外を指定した区分の項目が 0 件になる。
 * 外部由来（Codex のレビュー）・エージェント生成（セッションのレビュー・会話・仕様書）・一次記録
 * （コード・不具合履歴・修正コミット）を混ぜた DB で、R2 の 8 本を呼んで確かめる。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { upsertEntityFts } from '../../src/rag/ftsSync';
import { hybridSearchCaravanBook } from '../../src/rag/hybridSearchCaravanBook';
import { getBugCausality } from '../../src/retrieve/getBugCausality';
import { getBugHistory } from '../../src/retrieve/getBugHistory';
import { getPlanContext } from '../../src/retrieve/getPlanContext';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';
import { listRecurringBugs } from '../../src/retrieve/listRecurringBugs';
import { listReviewTargetHints } from '../../src/retrieve/listReviewTargetHints';
import { listUnaddressedReviewFindings } from '../../src/retrieve/listUnaddressedReviewFindings';
import { shapeSearchResponse } from '../../src/retrieve/shapeSearchResponse';
import { TRUSTS, type Trust } from '../../src/retrieve/trust';
import { createMockOllamaClient } from '../helpers/MockOllamaClient';

const NOW = new Date().toISOString();
const FILE = 'packages/web-app/src/auth.ts';
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

function run(sql: string, params: ReadonlyArray<string | number | null> = []): void {
  handle.db.run(sql, params);
}

function entity(id: string, type: string, name: string): void {
  run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
        summary, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, ?, ?, ?, '[]', '[]', '{}', 'authguard の要約', ?, ?, ?)`,
    [id, type, name, name, NOW, NOW, NOW],
  );
  upsertEntityFts(handle.db, id);
}

function edge(id: string, s: string, p: string, o: string, sourceType: string): void {
  run(
    `INSERT INTO caravan_edges
       (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ref')`,
    [id, s, p, o, NOW, NOW, sourceType],
  );
}

function review(id: string, sourceKind: string, reviewer: string, trust: Trust): void {
  entity(`ent-${id}`, 'Review', `review ${id}`);
  run(
    `INSERT INTO caravan_reviews
       (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewer, reviewed_at, recorded_at, trust)
     VALUES (?, ?, ?, ?, 'code', 'authguard review', ?, ?, ?, ?)`,
    [id, sourceKind, `ref-${id}`, `ent-${id}`, reviewer, NOW, NOW, trust],
  );
}

function finding(id: string, reviewId: string, extractedBy: string): void {
  entity(`ent-${id}`, 'ReviewFinding', `authguard finding ${id}`);
  run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_entity_id, finding_index, target_file_path, severity, finding_text, recorded_at, extracted_by)
     VALUES (?, ?, ?, 0, ?, 'error', 'authguard の検証が無い', ?, ?)`,
    [id, reviewId, `ent-${id}`, FILE, NOW, extractedBy],
  );
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-trust-items-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  run(
    `INSERT OR IGNORE INTO caravan_relation_types (predicate, cardinality, directionality, description)
     VALUES ('must', 'multiple_active', 'subject_to_object', 'test seed')`,
  );

  entity('file', 'File', FILE);
  entity('cause', 'Concept', 'authguard 原因');
  entity('dec', 'Decision', 'authguard を採用');
  entity('rule', 'Rule', 'authguard 入力検証');

  review('r-session', 'session', 'pr-review-toolkit:code-reviewer', 'agent');
  review('r-codex', 'review_doc', 'codex', 'external');
  finding('f-agent', 'r-session', 'parser:session');
  finding('f-ext', 'r-codex', 'parser:review_doc');

  run(
    `INSERT INTO caravan_episodes
       (id, session_id, message_uuid_start, message_uuid_end, agent_runtime, model, valid_from, recorded_at, raw_excerpt)
     VALUES ('ep1', 's1', 'm1', 'm2', 'claude_code', 'unknown', ?, ?, 'authguard の原因を会話で調べた記録です')`,
    [NOW, NOW],
  );
  run(`INSERT INTO caravan_episode_entities (episode_id, entity_id) VALUES ('ep1', 'file')`);

  for (const id of ['bf1', 'bf2']) {
    entity(`bug-${id}`, 'Bug', `authguard bug ${id}`);
    run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, bug_entity_id, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace, root_cause_episode_id)
       VALUES (?, ?, ?, 'web-app', 'regression', 'authguard crash', ?, ?, ?, 'test-repo', 'ep1')`,
      [id, `sha-${id}`, `bug-${id}`, JSON.stringify([FILE]), NOW, NOW],
    );
  }

  edge('e-code', 'file', 'relates_to', 'cause', 'code');
  edge('e-cause-bh', 'bug-bf1', 'caused_by', 'cause', 'bug_history');
  edge('e-cause-conv', 'bug-bf2', 'caused_by', 'cause', 'conversation');
  edge('e-dec-spec', 'dec', 'relates_to', 'file', 'spec');
  edge('e-dec-bug', 'dec', 'relates_to', 'bug-bf1', 'conversation');
  edge('e-must-spec', 'file', 'must', 'rule', 'spec');
  edge('e-must-code', 'file', 'must', 'cause', 'code');
  edge('e-precede-agent', 'ent-f-agent', 'precedes', 'bug-bf1', 'review');
  edge('e-precede-ext', 'ent-f-ext', 'precedes', 'bug-bf1', 'review');
  edge('e-flag-ext', 'ent-f-ext', 'flagged', 'file', 'review');
});

afterAll(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** 出典の配列か。検索の当たり経路（sources: ['bm25', 'vec']）と見分けるため、"<種別>:<ID>" の形で判定する */
function isSourceRefList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v.includes(':'));
}

/** 応答のうち出典（source / sources）を持つ項目をすべて集める。R2 の「項目」は出典を持つものと定義する（AC-09） */
function itemsOf(value: unknown, out: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const v of value) itemsOf(v, out);
  } else if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj['source'] === 'string' || isSourceRefList(obj['sources'])) out.push(obj);
    for (const v of Object.values(obj)) itemsOf(v, out);
  }
  return out;
}

async function callAll(exclude: Trust[] | undefined): Promise<Record<string, unknown>> {
  const db = handle.db;
  const search = await hybridSearchCaravanBook({
    db,
    ollama: createMockOllamaClient({ fixedEmbedding: Float32Array.from([1, 0, 0]) }),
    input: { query: 'authguard', final_limit: 20, exclude_trust: exclude },
  });
  return {
    get_bug_history: getBugHistory({ db, logger, exclude_trust: exclude }),
    get_review_history: getReviewHistory({ db, exclude_trust: exclude }),
    list_unaddressed_review_findings: listUnaddressedReviewFindings({ db, exclude_trust: exclude }),
    list_recurring_bugs: [
      ...listRecurringBugs({ db, package: 'web-app', logger, exclude_trust: exclude }),
      ...listRecurringBugs({ db, caused_by_entity_id: 'cause', minCount: 1, logger, exclude_trust: exclude }),
    ],
    list_review_target_hints: listReviewTargetHints({ db, logger, exclude_trust: exclude }),
    get_bug_causality: getBugCausality(db, { file_path: FILE, exclude_trust: exclude }),
    get_plan_context: getPlanContext(db, { target_paths: [FILE], exclude_trust: exclude }),
    search_normal: shapeSearchResponse(search, 'normal'),
    search_compact: shapeSearchResponse(search, 'compact'),
  };
}

describe('R2 の各項目に信頼区分がある（AC-10 前半）', () => {
  it('除外を指定しなければ、全ツールの全項目に区分が付き、3 区分とも現れる', async () => {
    const results = await callAll(undefined);
    const seen = new Set<unknown>();
    for (const [tool, result] of Object.entries(results)) {
      const items = itemsOf(result);
      expect({ tool, empty: items.length === 0 }).toEqual({ tool, empty: false });
      for (const item of items) {
        expect({ tool, source: item['source'] ?? item['sources'], trust: TRUSTS.includes(item['trust'] as Trust) })
          .toEqual({ tool, source: item['source'] ?? item['sources'], trust: true });
        seen.add(item['trust']);
      }
    }
    expect([...seen].sort()).toEqual(['agent', 'external', 'primary']);
  });

  it('区分は写像表どおり（Codex は external、セッションのレビューと会話は agent、コードと修正コミットは primary）', async () => {
    const r = await callAll(undefined);
    const findings = r['list_unaddressed_review_findings'] as Array<{ finding_id: string; trust: Trust }>;
    expect(Object.fromEntries(findings.map((f) => [f.finding_id, f.trust]))).toEqual({
      'f-agent': 'agent',
      'f-ext': 'external',
    });
    const causedBy = (r['list_recurring_bugs'] as Array<{ grouping: string; trust: Trust }>).find(
      (g) => g.grouping === 'caused_by',
    );
    // 「同じ原因」の結び付けに会話由来の edge を含むので、まとまりは agent
    expect(causedBy?.trust).toBe('agent');
    const entities = (r['search_normal'] as { entities: Array<{ id: string; trust: Trust }> }).entities;
    expect(entities.find((e) => e.id === 'file')?.trust).toBe('primary');
    expect(entities.find((e) => e.id === 'ent-f-ext')?.trust).toBe('external');
  });
});

describe('除外した区分の項目が 0 件になる（AC-10 後半）', () => {
  it.each([
    [['external'] as Trust[]],
    [['agent', 'external'] as Trust[]],
    [['primary'] as Trust[]],
    [['primary', 'agent'] as Trust[]],
  ])('exclude_trust = %j', async (exclude) => {
    const results = await callAll(exclude);
    for (const [tool, result] of Object.entries(results)) {
      const leaked = itemsOf(result).filter((item) => exclude.includes(item['trust'] as Trust));
      expect({ tool, leaked }).toEqual({ tool, leaked: [] });
    }
  });

  it('agent と external を除外しても、修正コミットの事実（primary）は返る', async () => {
    const r = await callAll(['agent', 'external']);
    expect((r['get_bug_history'] as unknown[]).length).toBe(2);
    const cards = (r['get_bug_causality'] as { cards: Array<{ root_cause_episode: unknown; precursor_findings: unknown[] }> })
      .cards;
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => c.root_cause_episode === null && c.precursor_findings.length === 0)).toBe(true);
  });
});
