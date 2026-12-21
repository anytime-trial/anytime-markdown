import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  CREATE_DOCTRINE_JUDGMENTS,
  CREATE_DOCTRINE_POINT_RESOLUTIONS,
  CREATE_FLIGHT_REVIEWS,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTIONS,
} from '@anytime-markdown/trail-activity';

import { entityId } from '../../src/canonical/entityId';
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import type { CaravanDbConnection, SqlValue } from '../../src/db/connection/types';
import { runMigrations } from '../../src/db/migrations/runner';
import { runJudgmentLogIncremental } from '../../src/pipeline/runJudgmentLogIncremental';
import { listJudgmentLogEmergencyReasons, matchEmergencyReason } from '../../src/retrieve/judgmentLogEmergencyReasons';

// 判断ログの取り込み（spec 31.trail/24 FR-JL-1〜5・§4.3）

const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const T0 = '2026-12-21T00:00:00.000Z';
const NOW = '2026-12-22T00:00:00.000Z';
const TASK = 'TASK-20261221-ingest';
const NORM = '/norms/spec/92.doctrine/p.ja.md';

let tmp: string;
let tasksDir: string;
let db: BetterSqlite3CaravanDb;

function rows(sql: string, params: (string | number | null)[] = []): Record<string, unknown>[] {
  return db.prepare(sql).all(...params) as Record<string, unknown>[];
}

function logPath(task = TASK): string {
  return path.join(tasksDir, task, 'log.md');
}

function writeLog(lines: string[], task = TASK): void {
  fs.mkdirSync(path.join(tasksDir, task), { recursive: true });
  fs.writeFileSync(logPath(task), lines.join('\n') + '\n');
}

/** 承認に必須の 4 つの子項目（spec 31.trail/24 §2.3） */
const MATERIALS = [
  '  - 根拠: 受け入れ基準を満たす',
  '  - 却下案: 列を 1 つにまとめる。理由: 検索しにくい',
  '  - 想定失敗: 古い log.md が警告で埋まる',
  '  - 成果物版: /docs/spec.ja.md@ABCDEF1',
  '  - 成果物版: /docs/b.md@sha256:0123456789ab',
];

function block(at: string, session: string, items: string[]): string[] {
  return [`## ${at} 判断ログ`, '', `セッション ID: ${session}（時刻は UTC）`, '', ...items, ''];
}

function run(opts: { readDoc?: (p: string) => string | null } = {}) {
  return runJudgmentLogIncremental({
    db,
    tasksDir,
    workspacePath: '/ws/anytime-markdown',
    now: () => NOW,
    readDoc: opts.readDoc ?? ((p) => (p === NORM ? '### DCT-1\n\n逐語の文\n- 承認: canon\n' : null)),
  });
}

function insertDrift(id: string, detectedAt: string): void {
  const subject = entityId('File', id);
  db.run(
    `INSERT OR IGNORE INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'File', ?, ?, ?, ?, ?)`,
    [subject, id, id, T0, T0, T0],
  );
  db.run(
    `INSERT INTO caravan_drift_events (id, subject_entity_id, predicate, drift_type, severity, detected_at)
     VALUES (?, ?, 'p', 'spec_vs_code', 'warn', ?)`,
    [id, subject, detectedAt],
  );
}

function insertFinding(id: string, addressedSha: string | null = null): string {
  const reviewId = entityId('Review', 'r1');
  db.run(
    `INSERT OR IGNORE INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Review', 'r1', 'r', ?, ?, ?)`,
    [reviewId, T0, T0, T0],
  );
  db.run(
    `INSERT OR IGNORE INTO caravan_reviews
       (id, source_kind, source_ref, source_hash, review_entity_id, target_kind, target_refs_json,
        title, reviewer, severity_overall, summary, body_excerpt, reviewed_at, recorded_at)
     VALUES (?, 'session', 'r1', '', ?, 'code', '[]', 't', 'x', 'info', '', '', ?, ?)`,
    [reviewId, reviewId, T0, T0],
  );
  const fe = entityId('ReviewFinding', id);
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'ReviewFinding', ?, 'f', ?, ?, ?)`,
    [fe, id, T0, T0, T0],
  );
  const index = rows(`SELECT COUNT(*) AS c FROM caravan_review_findings`)[0]['c'] as number;
  db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_entity_id, finding_index, finding_text, addressed_commit_sha, addressed_at, recorded_at)
     VALUES (?, ?, ?, ?, 'x', ?, ?, ?)`,
    [id, reviewId, fe, index, addressedSha, addressedSha === null ? null : T0, T0],
  );
  return fe;
}

function insertFlightReview(session: string): void {
  db.run(
    `INSERT INTO caravan_flight_reviews (session_id, ended_at, outcome, outcome_source, created_at, updated_at)
     VALUES (?, ?, 'achieved', 'self', ?, ?)`,
    [session, T0, T0, T0],
  );
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judgment-log-ingest-'));
  tasksDir = path.join(tmp, 'docs', 'records', 'tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  db = BetterSqlite3CaravanDb.openInCaravan();
  runMigrations(db);
  for (const ddl of [
    CREATE_INSTRUCTIONS,
    CREATE_INSTRUCTION_SESSIONS,
    CREATE_DOCTRINE_JUDGMENTS,
    CREATE_DOCTRINE_POINT_RESOLUTIONS,
    CREATE_FLIGHT_REVIEWS,
  ]) {
    db.execMany(ddl);
  }
});

afterEach(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('runJudgmentLogIncremental', () => {
  it('§2 の例を含む log.md から 4 群の行を作る', async () => {
    insertDrift('d1', T0);
    const fe = insertFinding('f1');
    insertFlightReview(S1);
    writeLog([
      ...block('2026-12-21 12:11', S1, [
        '- 目的: log.md を取り込む',
        '- 承認: 取り込み先（人: 修正して承認）。列を足す',
        '  - エージェント判断: 承認 / 網羅',
        '  - ゲート: escalate（underspecified_instruction）',
        '  - 論点: 既存行 → 削除する',
        '  - 論点: 名前',
        `  - 引用: ${NORM} §DCT-1 「逐語の文」`,
        ...MATERIALS,
        '- 承認: 小さな変更（代行: 承認）。条項どおり',
        '  - ゲート: delegable',
        `  - 引用: ${NORM} §DCT-1 「逐語の文」`,
        '  - 規範版: p.ja.md@abcdef1',
        '  - モデル: claude-opus-5-5',
        '  - 根拠: 条項どおり',
        '  - 却下案: なし',
        '  - 想定失敗: 条項の読み違い',
        '  - 成果物版: /docs/c.md@abcdef2',
        '- 承認: 欠けた代行（代行: 承認）。引用なし',
        '- drift 解決: #d1 是正。理由: 直した',
        '- レビュー対処: #f1 → abcdef1234',
        '- 緊急操作: rollback_executed 2026-12-21 12:05。理由: 誤コミット',
        `- 振り返り訂正: ${S1} 結果=failed`,
        '  - タグ: a, b',
        '  - メモ: 途中で止まった',
      ]),
      ...block('2026-12-21 13:00', S2, ['- 決定: x。理由: y', '- 完了: 済み']),
    ]);

    const result = await run();

    expect(result).toMatchObject({ status: 'success', items_processed: 1, items_failed: 0 });
    expect(rows(`SELECT id, summary, origin_session_id, started_at, closed_at, workspace_name, source_path FROM caravan_instructions`)).toEqual([
      {
        id: TASK,
        summary: 'log.md を取り込む',
        origin_session_id: S1,
        started_at: '2026-12-21T12:11:00.000Z',
        closed_at: '2026-12-21T13:00:00.000Z',
        workspace_name: 'anytime-markdown',
        source_path: logPath(),
      },
    ]);
    expect(rows(`SELECT session_id, sequence FROM caravan_instruction_sessions ORDER BY sequence`)).toEqual([
      { session_id: S1, sequence: 1 },
      { session_id: S2, sequence: 2 },
    ]);

    const judgments = rows(
      `SELECT subject, agent_judgment, coverage, human_decision, decided_at, delegated_at, gate_verdict,
              citation_count, resolved_count, citations_json, underspecified_points_json, instruction_id, model_id,
              materials_json, artifact_versions_json
         FROM caravan_doctrine_judgments ORDER BY id`,
    );
    expect(judgments.map((j) => [j['subject'], j['human_decision'], j['delegated_at']])).toEqual([
      ['取り込み先', 'modified', null],
      ['小さな変更', null, '2026-12-21T12:11:00.000Z'],
      // 条件を欠いた代行は代行にも人の判断にも数えない（判断待ち）
      ['欠けた代行', null, null],
    ]);
    // モデルは書いた判断だけに入り、書かない判断は NULL のまま
    expect(judgments.map((j) => j['model_id'])).toEqual([null, 'claude-opus-5-5', null]);
    // 判断の材料と成果物版（spec §2.3）。書かれていない承認は NULL
    expect(judgments.map((j) => [j['materials_json'], j['artifact_versions_json']].map((v) => (v === null ? null : JSON.parse(String(v)))))).toEqual([
      [
        {
          rationale: '受け入れ基準を満たす',
          rejected: [{ alternative: '列を 1 つにまとめる', reason: '検索しにくい' }],
          premortem: '古い log.md が警告で埋まる',
        },
        [
          { path: '/docs/spec.ja.md', version: 'abcdef1' },
          { path: '/docs/b.md', version: 'sha256:0123456789ab' },
        ],
      ],
      [{ rationale: '条項どおり', rejected: [], premortem: '条項の読み違い' }, [{ path: '/docs/c.md', version: 'abcdef2' }]],
      [null, null],
    ]);
    expect(judgments[0]).toMatchObject({
      agent_judgment: 'approve',
      coverage: 'covered',
      gate_verdict: 'escalate',
      citation_count: 1,
      resolved_count: 1,
      underspecified_points_json: '["既存行","名前"]',
      instruction_id: TASK,
    });
    expect(JSON.parse(String(judgments[0]['citations_json']))[0]).toMatchObject({ resolved: true, approval: 'canon' });
    expect(judgments[2]).toMatchObject({ agent_judgment: 'escalate', coverage: 'silent' });
    expect(rows(`SELECT point_text, answer_text FROM caravan_doctrine_point_resolutions`)).toEqual([
      { point_text: '既存行', answer_text: '削除する' },
    ]);

    expect(rows(`SELECT resolved_at, resolution_kind, resolution_note, resolution_source_path FROM caravan_drift_events`)).toEqual([
      { resolved_at: '2026-12-21T12:11:00.000Z', resolution_kind: 'fixed', resolution_note: '直した', resolution_source_path: logPath() },
    ]);
    expect(rows(`SELECT addressed_commit_sha, addressed_signals_json, addressed_source_path FROM caravan_review_findings`)).toEqual([
      { addressed_commit_sha: 'abcdef1234', addressed_signals_json: '["judgment_log"]', addressed_source_path: logPath() },
    ]);
    expect(rows(`SELECT confidence_label, valid_to FROM caravan_edges WHERE predicate = 'addresses' AND object_entity_id = ?`, [fe])).toEqual([
      { confidence_label: 'EXTRACTED', valid_to: null },
    ]);
    expect(rows(`SELECT outcome, outcome_source, tags, notes FROM caravan_flight_reviews`)).toEqual([
      { outcome: 'unachieved', outcome_source: 'manual', tags: '["a","b"]', notes: '途中で止まった' },
    ]);

    // 緊急操作の理由は項目表から引く（activity.db へは書かない）
    const reasons = listJudgmentLogEmergencyReasons(db);
    expect(matchEmergencyReason(reasons, 'rollback_executed', '2026-12-21T12:05:31.250Z')?.reason).toBe('誤コミット');
    expect(matchEmergencyReason(reasons, 'rollback_executed', '2026-12-21T12:07:00.000Z')).toBeNull();

    expect(rows(`SELECT COUNT(*) AS c FROM caravan_judgment_log_entries`)[0]['c']).toBe(10);
    // 欠けた代行の警告（FR-JL-5）
    expect(rows(`SELECT reason FROM caravan_failed_items WHERE scope = 'judgment_log'`).map((r) => r['reason'])).toEqual([
      'invalid_delegation',
    ]);
  });

  it('人の承認で材料が欠けると missing_materials を積み、承認は取り込む', async () => {
    writeLog(block('2026-12-21 12:11', S1, ['- 承認: X（人: 承認）。ok', '  - 根拠: r']));
    await run();
    expect(rows(`SELECT human_decision, materials_json, artifact_versions_json FROM caravan_doctrine_judgments`)).toEqual([
      { human_decision: 'approve', materials_json: '{"rationale":"r","rejected":null,"premortem":null}', artifact_versions_json: null },
    ]);
    expect(rows(`SELECT reason, item_key FROM caravan_failed_items WHERE scope = 'judgment_log'`)).toEqual([
      { reason: 'missing_materials', item_key: `${logPath()}#L5:missing_materials` },
    ]);
  });

  it('046 より前の DDL で作られた判断のテーブルへ、書く前に材料の列を足す', async () => {
    db.run(`DROP TABLE caravan_doctrine_point_resolutions`);
    db.run(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN artifact_versions_json`);
    db.run(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN materials_json`);
    writeLog(block('2026-12-21 12:11', S1, ['- 承認: X（人: 承認）。ok', ...MATERIALS]));
    const result = await run();
    expect(result).toMatchObject({ status: 'success', items_failed: 0 });
    expect(rows(`SELECT json_extract(materials_json, '$.rationale') AS r FROM caravan_doctrine_judgments`)).toEqual([
      { r: '受け入れ基準を満たす' },
    ]);
  });

  it('書式に無いラベルと自由な行は導出しないが、読めない申告として数えない', async () => {
    writeLog([
      '## メモ',
      ...block('2026-12-21 12:11', S1, ['- 目的: a', '- 事実: 測った値は 3 件', '補足の文']),
    ]);
    await run();
    expect(rows(`SELECT label FROM caravan_judgment_log_entries`).map((r) => r['label'])).toEqual(['目的']);
    expect(rows(`SELECT COUNT(*) AS c FROM caravan_failed_items WHERE scope = 'judgment_log'`)[0]['c']).toBe(0);
  });

  it('解釈の規則の版が違うハッシュで取り込んだファイルは、本文が同じでも読み直す', async () => {
    writeLog(block('2026-12-21 12:11', S1, ['- 目的: a']));
    await run();
    // 規則の版を含めずに作った旧来のハッシュ（本文 + NUL + index の説明）へ戻す
    const content = fs.readFileSync(logPath(), 'utf8');
    const legacy = createHash('sha256').update(content).update('\0').update('').digest('hex');
    db.run('UPDATE caravan_judgment_log_sources SET content_hash = ?', [legacy]);
    const second = await run();
    expect(second).toMatchObject({ files_skipped: 0 });
  });

  it('ハッシュが同じファイルは読み直さない', async () => {
    writeLog(block('2026-12-21 12:11', S1, ['- 目的: a']));
    await run();
    const second = await run();
    expect(second).toMatchObject({ items_processed: 0, files_skipped: 1 });
  });

  it('訂正を追記すると派生行が置き換わり、論点は消えない（ラチェット）', async () => {
    const first = block('2026-12-21 12:11', S1, [
      '- 目的: a',
      '- 承認: X（人: 差し戻し）。違う',
      '  - 論点: P1 → 回答',
    ]);
    writeLog(first);
    await run();
    writeLog([...first, ...block('2026-12-21 14:00', S1, ['- 承認: X（人: 承認）。直した', '  - 論点: P2'])]);
    await run();

    expect(rows(`SELECT human_decision, underspecified_points_json FROM caravan_doctrine_judgments`)).toEqual([
      { human_decision: 'approve', underspecified_points_json: '["P1","P2"]' },
    ]);
    expect(rows(`SELECT point_text FROM caravan_doctrine_point_resolutions`)).toEqual([{ point_text: 'P1' }]);
    expect(rows(`SELECT COUNT(*) AS c FROM caravan_judgment_log_entries`)[0]['c']).toBe(3);
  });

  it('drift 検出が記入より後に開き直した drift は解決し直さない', async () => {
    insertDrift('d1', '2026-12-21T12:30:00.000Z');
    insertDrift('d2', '2026-12-21T12:11:40.000Z');
    writeLog(block('2026-12-21 12:11', S1, ['- drift 解決: #d1 是正。理由: x', '- drift 解決: #d2 逸脱受容。理由: y']));
    await run();
    expect(rows(`SELECT id, resolved_at FROM caravan_drift_events ORDER BY id`)).toEqual([
      { id: 'd1', resolved_at: null },
      // 同じ分の中の検出は、記入の時点より前とみなす
      { id: 'd2', resolved_at: '2026-12-21T12:11:00.000Z' },
    ]);
  });

  it('自動解決し直された drift の出所だけを外し、解決は消さない', async () => {
    insertDrift('d1', T0);
    writeLog(block('2026-12-21 12:11', S1, ['- drift 解決: #d1 是正。理由: x']));
    await run();
    // ドリフト検出が開き直して自動解決した状態を作る（出所の列だけが残る）
    db.run(`UPDATE caravan_drift_events SET resolved_at = ?, resolution_note = 'auto: drift no longer present', resolution_kind = NULL`, [NOW]);
    fs.rmSync(logPath());
    await run();
    expect(rows(`SELECT resolved_at, resolution_note, resolution_source_path FROM caravan_drift_events`)).toEqual([
      { resolved_at: NOW, resolution_note: 'auto: drift no longer present', resolution_source_path: null },
    ]);
  });

  it('消えたファイルの派生行を消し、解決・対処・訂正を戻す', async () => {
    insertDrift('d1', T0);
    const fe = insertFinding('f1');
    insertFlightReview(S1);
    writeLog(block('2026-12-21 12:11', S1, [
      '- 目的: a',
      '- 承認: X（人: 承認）。ok',
      '  - 論点: P → A',
      '- drift 解決: #d1 是正。理由: x',
      '- レビュー対処: #f1 → abcdef1',
      `- 振り返り訂正: ${S1} 結果=success`,
    ]));
    await run();
    fs.rmSync(path.dirname(logPath()), { recursive: true });
    const result = await run();

    expect(result.files_removed).toBe(1);
    for (const t of ['caravan_instructions', 'caravan_instruction_sessions', 'caravan_doctrine_judgments', 'caravan_doctrine_point_resolutions', 'caravan_judgment_log_entries', 'caravan_judgment_log_sources']) {
      expect(rows(`SELECT COUNT(*) AS c FROM ${t}`)[0]['c']).toBe(0);
    }
    expect(rows(`SELECT resolved_at, resolution_kind FROM caravan_drift_events`)).toEqual([{ resolved_at: null, resolution_kind: null }]);
    expect(rows(`SELECT addressed_commit_sha FROM caravan_review_findings`)).toEqual([{ addressed_commit_sha: null }]);
    expect(rows(`SELECT COUNT(*) AS c FROM caravan_edges WHERE object_entity_id = ?`, [fe])[0]['c']).toBe(0);
    expect(rows(`SELECT outcome, outcome_source FROM caravan_flight_reviews`)).toEqual([{ outcome: 'unknown', outcome_source: 'machine' }]);
  });

  it('records/tasks が無いときは何も消さない', async () => {
    writeLog(block('2026-12-21 12:11', S1, ['- 目的: a']));
    await run();
    fs.rmSync(tasksDir, { recursive: true });
    const result = await run();
    expect(result.status).toBe('partial');
    expect(rows(`SELECT COUNT(*) AS c FROM caravan_instructions`)[0]['c']).toBe(1);
  });

  it('見つからない ID は警告にし、後で現れたら次の回に取り込む', async () => {
    writeLog(block('2026-12-21 12:11', S1, [
      '- drift 解決: #d9 是正。理由: x',
      '- レビュー対処: #f9 → abcdef1',
      `- 振り返り訂正: ${S2} 結果=partial`,
    ]));
    await run();
    expect(rows(`SELECT reason FROM caravan_failed_items WHERE scope = 'judgment_log' ORDER BY reason`).map((r) => r['reason'])).toEqual([
      'unknown_drift',
      'unknown_finding',
      'unknown_flight_session',
    ]);
    insertDrift('d9', T0);
    insertFinding('f9');
    insertFlightReview(S2);
    const second = await run();
    expect(second.items_processed).toBe(1);
    expect(rows(`SELECT COUNT(*) AS c FROM caravan_failed_items WHERE scope = 'judgment_log'`)[0]['c']).toBe(0);
    expect(rows(`SELECT resolution_kind FROM caravan_drift_events`)).toEqual([{ resolution_kind: 'fixed' }]);
    expect(rows(`SELECT pending_refs FROM caravan_judgment_log_sources`)).toEqual([{ pending_refs: 0 }]);
  });

  it('log.md 以外の手動訂正は引き取らずに警告し、ファイルが消えても残す', async () => {
    db.run(
      `INSERT INTO caravan_flight_reviews (session_id, ended_at, outcome, outcome_source, tags, notes, created_at, updated_at)
       VALUES (?, ?, 'partial', 'manual', '["legacy"]', '人が直した', ?, ?)`,
      [S1, T0, T0, T0],
    );
    writeLog(block('2026-12-21 12:11', S1, [`- 振り返り訂正: ${S1} 結果=success`]));
    await run();

    expect(rows(`SELECT reason FROM caravan_failed_items WHERE scope = 'judgment_log'`)).toEqual([{ reason: 'owned_by_other_log' }]);
    // 参照先は在るので読み直しを待たない
    expect(rows(`SELECT pending_refs FROM caravan_judgment_log_sources`)).toEqual([{ pending_refs: 0 }]);
    fs.rmSync(path.dirname(logPath()), { recursive: true });
    await run();
    expect(rows(`SELECT outcome, outcome_source, tags, notes, correction_source_path FROM caravan_flight_reviews`)).toEqual([
      { outcome: 'partial', outcome_source: 'manual', tags: '["legacy"]', notes: '人が直した', correction_source_path: null },
    ]);
  });

  it('別のコミットへ対処済みの指摘は付け替えずに警告する', async () => {
    insertFinding('f1', 'fedcba9876');
    writeLog(block('2026-12-21 12:11', S1, ['- レビュー対処: #f1 → abcdef1']));
    await run();
    expect(rows(`SELECT addressed_commit_sha, addressed_source_path FROM caravan_review_findings`)).toEqual([
      { addressed_commit_sha: 'fedcba9876', addressed_source_path: null },
    ]);
    expect(rows(`SELECT reason FROM caravan_failed_items WHERE scope = 'judgment_log'`)).toEqual([{ reason: 'finding_already_addressed' }]);
  });

  it('MCP 由来の同じ判断は引き取り、別の log.md の判断は触らない', async () => {
    db.run(
      `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at)
       VALUES (?, 'X', 'reject', 'silent', ?, ?, ?)`,
      [S1, T0, T0, T0],
    );
    writeLog(block('2026-12-21 12:11', S1, ['- 承認: X（人: 承認）。ok']));
    writeLog(block('2026-12-21 12:20', S1, ['- 承認: X（人: 差し戻し）。no']), 'TASK-20261221-other');
    const result = await run();
    expect(result.items_processed).toBe(2);
    expect(rows(`SELECT human_decision, source_path FROM caravan_doctrine_judgments`)).toEqual([
      { human_decision: 'approve', source_path: logPath() },
    ]);
    const other = rows(`SELECT reason, item_key FROM caravan_failed_items WHERE scope = 'judgment_log' AND reason = 'owned_by_other_log'`);
    expect(other.some((r) => String(r['item_key']).startsWith(logPath('TASK-20261221-other')))).toBe(true);
  });

  /** BEGIN IMMEDIATE を最初の 1 回だけ失敗させ、ROLLBACK の呼び出しを数える接続 */
  function failingBeginDb(): { conn: CaravanDbConnection; rollbacks: () => number } {
    let failed = false;
    let rollbacks = 0;
    const conn = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== 'run') return Reflect.get(target, prop, receiver);
        return (sql: string, params?: ReadonlyArray<SqlValue>) => {
          if (sql === 'BEGIN IMMEDIATE' && !failed) {
            failed = true;
            throw new Error('SQLITE_BUSY: database is locked');
          }
          if (sql === 'ROLLBACK') rollbacks += 1;
          return target.run(sql, params);
        };
      },
    });
    return { conn, rollbacks: () => rollbacks };
  }

  it('BEGIN が失敗したファイルは begin_error を記録して次のファイルへ進み、ROLLBACK しない', async () => {
    writeLog(block('2026-12-21 12:11', S1, ['- 目的: a']), 'TASK-20261221-a');
    writeLog(block('2026-12-21 12:11', S2, ['- 目的: b']), 'TASK-20261221-b');
    const { conn, rollbacks } = failingBeginDb();

    const result = await runJudgmentLogIncremental({ db: conn, tasksDir, workspacePath: '/ws/x', now: () => NOW, readDoc: () => null });

    expect(result).toMatchObject({ status: 'partial', items_processed: 1, items_failed: 1 });
    expect(rows(`SELECT id FROM caravan_instructions`)).toEqual([{ id: 'TASK-20261221-b' }]);
    expect(rows(`SELECT reason, item_key FROM caravan_failed_items WHERE scope = 'judgment_log'`)).toEqual([
      { reason: 'begin_error', item_key: `${logPath('TASK-20261221-a')}#ingest` },
    ]);
    expect(rollbacks()).toBe(0);
  });

  it('消えたファイルの削除で BEGIN が失敗しても、次のファイルへ進み ROLLBACK しない', async () => {
    writeLog(block('2026-12-21 12:11', S1, ['- 目的: a']), 'TASK-20261221-a');
    writeLog(block('2026-12-21 12:11', S2, ['- 目的: b']), 'TASK-20261221-b');
    await run();
    fs.rmSync(path.dirname(logPath('TASK-20261221-a')), { recursive: true });
    fs.rmSync(path.dirname(logPath('TASK-20261221-b')), { recursive: true });
    const { conn, rollbacks } = failingBeginDb();

    const result = await runJudgmentLogIncremental({ db: conn, tasksDir, workspacePath: '/ws/x', now: () => NOW, readDoc: () => null });

    expect(result).toMatchObject({ files_removed: 1, items_failed: 1 });
    expect(rows(`SELECT reason FROM caravan_failed_items WHERE scope = 'judgment_log'`)).toEqual([{ reason: 'begin_error' }]);
    expect(rollbacks()).toBe(0);
  });

  it('1 ファイルの失敗は他のファイルを止めない', async () => {
    writeLog(block('2026-12-21 12:11', S1, ['- 目的: a']));
    writeLog(block('2026-12-21 12:11', S2, ['- 目的: b']), 'TASK-20261221-bad');
    // 片方のファイルを読めなくする（ディレクトリに置き換える）
    fs.rmSync(logPath('TASK-20261221-bad'));
    fs.mkdirSync(logPath('TASK-20261221-bad'));
    const result = await run();
    expect(result).toMatchObject({ status: 'partial', items_processed: 1, items_failed: 1 });
    expect(rows(`SELECT id FROM caravan_instructions`)).toEqual([{ id: TASK }]);
  });

  it('旧名のテーブルが改名を待つ間は項目表だけ入れ、改名されたら入れる', async () => {
    // 旧名の instructions が在る DB（FlightRecordDatabase が後で caravan_instructions へ改名する）
    db.execMany('DROP TABLE caravan_instruction_sessions; DROP TABLE caravan_instructions');
    db.execMany(CREATE_INSTRUCTIONS.replace('caravan_instructions', 'instructions'));
    writeLog(block('2026-12-21 12:11', S1, ['- 目的: a']));
    await run();
    expect(rows(`SELECT pending_refs FROM caravan_judgment_log_sources`)).toEqual([{ pending_refs: 1 }]);
    db.execMany('ALTER TABLE instructions RENAME TO caravan_instructions');
    await run();
    expect(rows(`SELECT id FROM caravan_instructions`)).toEqual([{ id: TASK }]);
  });
});
