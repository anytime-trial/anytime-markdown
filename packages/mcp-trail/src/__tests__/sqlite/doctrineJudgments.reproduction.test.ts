import BetterSqlite3, { type Database } from 'better-sqlite3';
import {
  ensureDoctrineJudgmentsTable,
  recordDoctrineJudgmentDirect,
  recordHumanDecisionDirect,
  listDoctrineJudgmentsBySession,
  type DoctrineJudgmentInput,
} from '../../sqlite/doctrineJudgments';

// K5（FR-12・FR-40・SEC-04、AC-13）: 判定を後から再現できるよう、入力・モデル・規範の版・人の理由を残す

function judgment(overrides: Partial<DoctrineJudgmentInput> = {}): DoctrineJudgmentInput {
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

  it('ゲートへの申告・モデル・規範の版を保存する', () => {
    recordDoctrineJudgmentDirect(db, {
      ...judgment(),
      gateInputs: {
        target_paths: ['/a.ts'],
        severity: 'high',
        operation_kind: 'persistent_data_write',
        underspecified_points: [],
        odd: TEST_ODD,
      },
      modelId: 'claude-opus-5-5',
      doctrineVersions: [{ doc_path: '/docs/a.md', blob: 'abc' }],
    });
    const row = readRow(db);
    expect(JSON.parse(row.gate_inputs_json ?? 'null')).toEqual({
      target_paths: ['/a.ts'],
      severity: 'high',
      operation_kind: 'persistent_data_write',
      underspecified_points: [],
      odd: TEST_ODD,
    });
    expect(row.model_id).toBe('claude-opus-5-5');
    expect(JSON.parse(row.doctrine_versions_json ?? 'null')).toEqual([{ doc_path: '/docs/a.md', blob: 'abc' }]);
  });

  it('申告しなかった値は NULL のまま残す（記録されなかったことを表す）', () => {
    recordDoctrineJudgmentDirect(db, judgment());
    expect(readRow(db)).toEqual({
      gate_inputs_json: null,
      model_id: null,
      doctrine_versions_json: null,
      human_reason: null,
      human_premises_json: null,
    });
  });

  it('人の判断に理由と前提を残せる', () => {
    const { id } = recordDoctrineJudgmentDirect(db, judgment());
    recordHumanDecisionDirect(db, {
      id,
      decision: 'modified',
      reason: '列は任意にする',
      premises: ['既存の呼び出しを壊さない', 'NULL は未記録を表す'],
    });
    const row = readRow(db);
    expect(row.human_reason).toBe('列は任意にする');
    expect(JSON.parse(row.human_premises_json ?? 'null')).toEqual(['既存の呼び出しを壊さない', 'NULL は未記録を表す']);
  });

  it('理由を渡さない人の判断は、以前の理由を残さず NULL にする', () => {
    const { id } = recordDoctrineJudgmentDirect(db, judgment());
    recordHumanDecisionDirect(db, { id, decision: 'reject', reason: '最初の理由', premises: ['p'] });
    recordHumanDecisionDirect(db, { id, decision: 'approve' });
    const row = readRow(db);
    expect(row.human_reason).toBeNull();
    expect(row.human_premises_json).toBeNull();
  });

  it('再記録は人の判断と一緒に理由と前提もリセットする（変わった判断に古い理由を残さない）', () => {
    const { id } = recordDoctrineJudgmentDirect(db, judgment());
    recordHumanDecisionDirect(db, { id, decision: 'approve', reason: 'r', premises: ['p'] });
    recordDoctrineJudgmentDirect(db, { ...judgment(), modelId: 'claude-sonnet-5-5' });
    const row = readRow(db);
    expect(row.human_reason).toBeNull();
    expect(row.human_premises_json).toBeNull();
    expect(row.model_id).toBe('claude-sonnet-5-5');
  });

  it('K5 より前の DB には ALTER で 5 列を足し、既存行は NULL のまま残す', () => {
    const legacy = new BetterSqlite3(':memory:');
    try {
      ensureDoctrineJudgmentsTable(legacy);
      for (const column of [
        'gate_inputs_json',
        'model_id',
        'doctrine_versions_json',
        'human_reason',
        'human_premises_json',
      ]) {
        legacy.exec(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN ${column}`);
      }
      recordDoctrineJudgmentDirect(legacy, judgment());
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
    recordDoctrineJudgmentDirect(db, judgment());
    expect(() => db.exec(`UPDATE caravan_doctrine_judgments SET human_premises_json = 'not json'`)).toThrow();
  });

  it('一覧（list_instruction_judgments の供給元）に再現用の値を載せ、未記録は null で返す', () => {
    const { id } = recordDoctrineJudgmentDirect(db, {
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
    recordHumanDecisionDirect(db, { id, decision: 'approve', reason: 'r', premises: ['p'] });
    recordDoctrineJudgmentDirect(db, { ...judgment(), subject: '旧形式' });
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

  it('再現用の列が無い旧 DB でも一覧は読める（読み取り経路は DDL を走らせない）', () => {
    recordDoctrineJudgmentDirect(db, judgment());
    for (const column of ['gate_inputs_json', 'model_id', 'doctrine_versions_json', 'human_reason', 'human_premises_json']) {
      db.exec(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN ${column}`);
    }
    const [view] = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(view).toMatchObject({ modelId: null, gateInputs: null, humanPremises: null });
  });
});
