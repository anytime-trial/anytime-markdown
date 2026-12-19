import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../src/db/migrations/runner';
import {
  countLlmGeneratedMemory,
  countUndeterminedEntities,
  unsafePurgeLlmGeneratedMemory,
} from '../../src/maintenance/purgeLlmGeneratedMemory';

const AT = '2026-01-01T00:00:00.000Z';

const EXPECTED = {
  episodes: 1,
  conversationEdges: 3,
  specClaimEdges: 1,
  entities: 4,
  extractedFindings: 0,
  specSummaries: 1,
  findingCategories: 2,
  embeddings: 2,
  detachedBugFixLinks: 1,
  pipelineRows: 3,
};

describe('purgeLlmGeneratedMemory', () => {
  let db: BetterSqlite3CaravanDb;

  const entity = (id: string, type: string, attributes: object = {}): void => {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, attributes_json, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, type, id, id, JSON.stringify(attributes), AT, AT, AT],
    );
  };
  const edge = (id: string, subject: string, object: string, sourceType: string, sourceRef: string): void => {
    db.run(
      `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
       VALUES (?, ?, 'relates_to', ?, ?, ?, ?, ?)`,
      [id, subject, object, AT, AT, sourceType, sourceRef],
    );
  };
  const finding = (id: string, category: string, inferredBy: string): void => {
    entity(`fe-${id}`, 'ReviewFinding');
    db.run(
      `INSERT INTO caravan_review_findings
         (id, review_id, finding_entity_id, finding_index, category, severity, finding_text, suggestion_text, category_inferred_by, recorded_at)
       VALUES (?, 'rv', ?, ?, ?, 'warn', 't', '', ?, ?)`,
      [id, `fe-${id}`, id.length, category, inferredBy, AT],
    );
  };
  const ids = (sql: string): string[] => (db.exec(sql)[0]?.values ?? []).map((r) => String(r[0]));

  beforeEach(() => {
    db = BetterSqlite3CaravanDb.openInCaravan();
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db);

    // 会話だけが作った実体
    entity('conv-person', 'Person');
    entity('conv-task', 'Task');
    // 仕様の主張だけが作った実体
    entity('claim-a', 'Concept', { source: 'spec_claim', spec_doc_id: 'sd' });
    entity('claim-b', 'Concept', { source: 'spec_claim', spec_doc_id: 'sd' });
    // 会話からも参照されるが、ほかの取り込みが持つ実体
    entity('code-file', 'File', { repo: 'r', package: 'p' });
    entity('code-fn', 'Function');
    entity('bug', 'Bug');
    entity('drifted', 'File');
    entity('spec-doc', 'Concept', { kind: 'spec_doc' });
    entity('c4-el', 'Package', { c4_id: 'c4-el' });

    db.run(
      `INSERT INTO caravan_episodes (id, session_id, message_uuid_start, message_uuid_end, agent_runtime, model, valid_from, raw_excerpt, recorded_at)
       VALUES ('ep', 's', 'm1', 'm2', 'claude_code', 'x', ?, '原文', ?)`,
      [AT, AT],
    );
    for (const id of ['conv-person', 'conv-task', 'code-file', 'code-fn', 'bug', 'drifted']) {
      db.run(`INSERT INTO caravan_episode_entities (episode_id, entity_id) VALUES ('ep', ?)`, [id]);
    }
    edge('e-conv1', 'conv-person', 'conv-task', 'conversation', 'ep');
    edge('e-conv2', 'code-fn', 'conv-task', 'conversation', 'ep');
    edge('e-conv3', 'conv-person', 'code-file', 'conversation', 'ep');
    edge('e-claim', 'claim-a', 'claim-b', 'spec', 'spec_doc#sd');
    edge('e-scope', 'spec-doc', 'c4-el', 'spec', 'sd');
    edge('e-code', 'code-file', 'code-fn', 'code', 'ast_node:x');

    db.run(
      `INSERT INTO caravan_spec_documents (id, rel_path, type, title, c4_scope_json, updated_at, source_hash, summary, embedding, recorded_at)
       VALUES ('sd', 'a.md', 'spec', 't', '[]', ?, 'h', '要約', x'00', ?)`,
      [AT, AT],
    );
    db.run(`UPDATE caravan_entities SET embedding = x'00' WHERE id = 'code-fn'`);
    db.run(
      `INSERT INTO caravan_bug_fixes (id, commit_sha, bug_entity_id, package, category, subject_summary, affected_file_paths_json, committed_at, recorded_at, root_cause_episode_id)
       VALUES ('bf', 'sha', 'bug', 'p', 'logic', 's', '[]', ?, ?, 'ep')`,
      [AT, AT],
    );
    db.run(
      `INSERT INTO caravan_drift_events (id, subject_entity_id, predicate, drift_type, severity, detected_at)
       VALUES ('d', 'drifted', 'p', 'review_unfixed', 'warn', ?)`,
      [AT],
    );
    entity('rv', 'Review');
    db.run(
      `INSERT INTO caravan_reviews (id, source_kind, source_ref, review_entity_id, title, target_kind, target_refs_json, reviewer, severity_overall, reviewed_at, recorded_at)
       VALUES ('rv', 'review_doc', 'r.md', 'rv', 't', 'code', '[]', 'x', 'warn', ?, ?)`,
      [AT, AT],
    );
    finding('f', 'security', '');
    finding('ff', 'logic', 'llm');
    finding('fff', 'other', 'pending_llm');

    db.run(`INSERT INTO caravan_pipeline_state (scope, status) VALUES ('conversation_incremental', 'error'), ('spec_incremental', 'idle')`);
    for (const [scope, key, reason] of [
      ['spec', 'a', 'llm_error'],
      ['spec', 'b', 'parse_error'],
      ['conversation', 'c', 'x'],
    ]) {
      db.run(
        `INSERT INTO caravan_failed_items (scope, item_key, failed_at, reason, detail) VALUES (?, ?, ?, ?, '')`,
        [scope, key, AT, reason],
      );
    }
  });

  afterEach(() => db.close());

  test('数えるだけでは何も変わらない', () => {
    expect(countLlmGeneratedMemory(db)).toEqual(EXPECTED);
    expect(countLlmGeneratedMemory(db)).toEqual(EXPECTED);
    expect(ids('SELECT id FROM caravan_episodes')).toEqual(['ep']);
  });

  test('生成物だけを消し、ほかの取り込みが参照する実体と行を残す', () => {
    expect(unsafePurgeLlmGeneratedMemory(db)).toEqual(EXPECTED);

    expect(ids('SELECT id FROM caravan_edges ORDER BY id')).toEqual(['e-code', 'e-scope']);
    expect(ids(`SELECT id FROM caravan_entities WHERE type NOT IN ('Review', 'ReviewFinding') ORDER BY id`)).toEqual(
      ['bug', 'c4-el', 'code-file', 'code-fn', 'drifted', 'spec-doc'],
    );
    expect(ids('SELECT COALESCE(root_cause_episode_id, \'null\') FROM caravan_bug_fixes')).toEqual(['null']);
    expect(ids('SELECT category FROM caravan_review_findings ORDER BY id')).toEqual(['security', 'other', 'other']);
    expect(ids('SELECT scope FROM caravan_pipeline_state')).toEqual(['spec_incremental']);
    expect(ids('SELECT item_key FROM caravan_failed_items')).toEqual(['b']);
    expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);

    expect(Object.values(countLlmGeneratedMemory(db)).every((n) => n === 0)).toBe(true);
  });

  test('エピソードと辺が先に消えた会話由来の実体も消し、由来を確定できない実体は残して数える', () => {
    entity('orphan-task', 'Task');
    entity('orphan-question', 'Question');
    entity('orphan-file', 'File');
    entity('orphan-tool-attr', 'Tool', { version: '1' });

    expect(countLlmGeneratedMemory(db).entities).toBe(EXPECTED.entities + 2);
    expect(countUndeterminedEntities(db)).toBe(2);
    unsafePurgeLlmGeneratedMemory(db);
    expect(ids(`SELECT id FROM caravan_entities WHERE id LIKE 'orphan-%' ORDER BY id`)).toEqual([
      'orphan-file',
      'orphan-tool-attr',
    ]);
    expect(countUndeterminedEntities(db)).toBe(2);
  });

  test('LLM が再抽出した指摘は、辺と実体ごと消す', () => {
    finding('ffff', 'logic', '');
    db.run(`UPDATE caravan_review_findings SET extracted_by = 'llm:x' WHERE id = 'ffff'`);
    edge('e-flagged', 'rv', 'fe-ffff', 'review', 'x');
    edge('e-kept', 'rv', 'fe-f', 'review', 'y');

    expect(countLlmGeneratedMemory(db).extractedFindings).toBe(1);
    unsafePurgeLlmGeneratedMemory(db);
    expect(ids('SELECT id FROM caravan_review_findings ORDER BY id')).toEqual(['f', 'ff', 'fff']);
    expect(ids(`SELECT id FROM caravan_entities WHERE id IN ('fe-ffff', 'rv', 'fe-f') ORDER BY id`)).toEqual(['fe-f', 'rv']);
    expect(ids(`SELECT id FROM caravan_edges WHERE source_type = 'review'`)).toEqual(['e-kept']);
    expect(countLlmGeneratedMemory(db).extractedFindings).toBe(0);
  });

  test('途中で失敗したら全体を巻き戻す', () => {
    db.run(
      `CREATE TRIGGER fail_purge BEFORE UPDATE OF summary ON caravan_spec_documents
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    expect(() => unsafePurgeLlmGeneratedMemory(db)).toThrow(/boom/);
    expect(ids('SELECT id FROM caravan_episodes')).toEqual(['ep']);
    expect(ids(`SELECT id FROM caravan_edges WHERE source_type = 'conversation' ORDER BY id`)).toHaveLength(3);
  });
});
