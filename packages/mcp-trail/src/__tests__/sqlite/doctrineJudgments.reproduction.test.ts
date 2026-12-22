import BetterSqlite3, { type Database } from 'better-sqlite3';
import { ensureDoctrineJudgmentsTable, listDoctrineJudgmentsBySession } from '../../sqlite/doctrineJudgments';
import { insertJudgmentRow, setHumanDecision, type JudgmentRowInput } from '../helpers/judgmentFixtures';

// K5（FR-12・FR-40・SEC-04、AC-13）: 判定を後から再現できるよう、入力・モデル・規範の版・人の理由を残す

function judgment(overrides: Partial<JudgmentRowInput> = {}): JudgmentRowInput {
  return {
    sessionId: 'session-1',
    subject: 'K5 の What 承認',
    judgment: 'approve',
    coverage: 'covered',
    citations: [
      {
        docPath: '/docs/a.md',
        section: 's',
        quote: 'q',
        resolved: true,
        reason: 'ok',
        approval: 'canon',
      },
    ],
    instructionId: 'instr-test',
    ...overrides,
  };
}

// OddResolution のうち最小の形。保存と読み戻しの往復だけを見るので中身は問わない
const TEST_ODD = { kind: 'invalid', reason: 'test fixture' } as const;

interface ReproRow {
  gate_inputs_json: string | null;
  model_id: string | null;
  doctrine_versions_json: string | null;
  human_reason: string | null;
  human_premises_json: string | null;
}

function readRow(db: Database): ReproRow {
  return db
    .prepare(
      `SELECT gate_inputs_json, model_id, doctrine_versions_json, human_reason, human_premises_json
         FROM caravan_doctrine_judgments`,
    )
    .get() as ReproRow;
}

describe('doctrineJudgments: 再現用の列（K5）', () => {
  let db: Database;

  beforeEach(() => {
    db = new BetterSqlite3(':memory:');
    ensureDoctrineJudgmentsTable(db);
  });

  afterEach(() => {
    db.close();
  });

  it('K5 より前の DB には ALTER で 5 列を足し、既存行は NULL のまま残す', () => {
    const legacy = new BetterSqlite3(':memory:');
    try {
      insertJudgmentRow(legacy, judgment());
      for (const column of [
        'gate_inputs_json',
        'model_id',
        'doctrine_versions_json',
        'human_reason',
        'human_premises_json',
      ]) {
        legacy.exec(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN ${column}`);
      }
      ensureDoctrineJudgmentsTable(legacy);
      const names = (legacy.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect(names).toEqual(
        expect.arrayContaining(['gate_inputs_json', 'model_id', 'doctrine_versions_json', 'human_reason', 'human_premises_json']),
      );
      expect(readRow(legacy).model_id).toBeNull();
    } finally {
      legacy.close();
    }
  });

  it('JSON 列に壊れた値は入らない（CHECK）', () => {
    insertJudgmentRow(db, judgment());
    expect(() => db.exec(`UPDATE caravan_doctrine_judgments SET human_premises_json = 'not json'`)).toThrow();
  });

  it('一覧（list_instruction_judgments の供給元）に再現用の値を載せ、未記録は null で返す', () => {
    insertJudgmentRow(db, {
      ...judgment(),
      gateInputs: {
        target_paths: null,
        severity: 'low',
        operation_kind: 'code_change',
        underspecified_points: null,
        odd: TEST_ODD,
      },
      modelId: 'claude-opus-5-5',
      doctrineVersions: [{ doc_path: '/docs/a.md', blob: null }],
    });
    setHumanDecision(db, { sessionId: 'session-1', subject: judgment().subject }, 'approve', { reason: 'r', premises: ['p'] });
    insertJudgmentRow(db, { ...judgment(), subject: '旧形式' });
    const [first, second] = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(first).toMatchObject({
      gateInputs: {
        target_paths: null,
        severity: 'low',
        operation_kind: 'code_change',
        underspecified_points: null,
        odd: TEST_ODD,
      },
      modelId: 'claude-opus-5-5',
      doctrineVersions: [{ doc_path: '/docs/a.md', blob: null }],
      humanReason: 'r',
      humanPremises: ['p'],
      parseError: null,
    });
    expect(second).toMatchObject({
      gateInputs: null,
      modelId: null,
      doctrineVersions: null,
      humanReason: null,
      humanPremises: null,
    });
  });

  it('log.md 由来の形（ODD なしの申告・コミット SHA の規範版・モデルなし）を読む', () => {
    insertJudgmentRow(db, {
      ...judgment(),
      gateInputs: { target_paths: ['/a.ts'], severity: 'low', operation_kind: 'code_change', underspecified_points: [] },
      doctrineVersions: [{ doc_path: 'norm.ja.md', commit_sha: 'abc1234' }],
    });
    const [view] = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(view).toMatchObject({
      gateInputs: { target_paths: ['/a.ts'], severity: 'low', operation_kind: 'code_change', underspecified_points: [] },
      doctrineVersions: [{ doc_path: 'norm.ja.md', commit_sha: 'abc1234' }],
      modelId: null,
      parseError: null,
    });
  });

  it('材料の 2 列を旧 DB へ足し、一覧に materials / artifactVersions を載せる（未記録は null）', () => {
    const legacy = new BetterSqlite3(':memory:');
    try {
      ensureDoctrineJudgmentsTable(legacy);
      legacy.exec(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN artifact_versions_json`);
      legacy.exec(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN materials_json`);
      ensureDoctrineJudgmentsTable(legacy);
      const fresh = new BetterSqlite3(':memory:');
      ensureDoctrineJudgmentsTable(fresh);
      const names = (d: Database) =>
        (d.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>).map((c) => c.name);
      expect(names(legacy)).toEqual(names(fresh));
      fresh.close();
    } finally {
      legacy.close();
    }
    insertJudgmentRow(db, judgment());
    insertJudgmentRow(db, { ...judgment(), subject: '材料なし' });
    db.prepare(
      `UPDATE caravan_doctrine_judgments SET materials_json = ?, artifact_versions_json = ? WHERE subject = ?`,
    ).run(
      JSON.stringify({ rationale: 'r', rejected: [{ alternative: 'a', reason: 'b' }], premortem: 'p' }),
      JSON.stringify([{ path: '/a.md', version: 'abcdef1' }]),
      judgment().subject,
    );
    expect(() => db.exec(`UPDATE caravan_doctrine_judgments SET materials_json = '[]'`)).toThrow();
    const [first, second] = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(first).toMatchObject({
      materials: { rationale: 'r', rejected: [{ alternative: 'a', reason: 'b' }], premortem: 'p' },
      artifactVersions: [{ path: '/a.md', version: 'abcdef1' }],
      parseError: null,
    });
    expect(second).toMatchObject({ materials: null, artifactVersions: null });
  });

  it('再現用の列が無い旧 DB でも一覧は読める（読み取り経路は DDL を走らせない）', () => {
    insertJudgmentRow(db, judgment());
    for (const column of [
      'gate_inputs_json',
      'model_id',
      'doctrine_versions_json',
      'human_reason',
      'human_premises_json',
      'materials_json',
      'artifact_versions_json',
    ]) {
      db.exec(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN ${column}`);
    }
    const [view] = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(view).toMatchObject({ modelId: null, gateInputs: null, humanPremises: null, materials: null, artifactVersions: null });
  });
});
