import BetterSqlite3, { type Database } from 'better-sqlite3';
import {
  ensureDoctrineJudgmentsTable,
  getDoctrineAgreementDirect,
  listDoctrineJudgmentsBySession,
} from '../../sqlite/doctrineJudgments';
import { insertJudgmentRow, setDelegated, setHumanDecision, type JudgmentRowInput } from '../helpers/judgmentFixtures';
import type { CitationApproval, ResolvedCitation } from '../../doctrine/resolveCitations';

function resolvedCitation(resolved = true, approval: CitationApproval = 'canon'): ResolvedCitation {
  return {
    docPath: '/docs/spec/92.doctrine/principles.ja.md',
    section: 'エラー処理',
    quote: 'ゲートは fail-closed、記録は fail-open とする。',
    resolved,
    reason: resolved ? 'ok' : 'quote_not_found',
    approval: resolved ? approval : 'unknown',
  };
}

function judgment(overrides: Partial<JudgmentRowInput> = {}): JudgmentRowInput {
  return {
    sessionId: 'session-1',
    subject: 'doctrine-judgment 機能仕様書の What 承認',
    judgment: 'approve',
    coverage: 'covered',
    citations: [resolvedCitation()],
    instructionId: 'instr-test',
    ...overrides,
  };
}

describe('doctrineJudgments', () => {
  let db: Database;

  beforeEach(() => {
    db = new BetterSqlite3(':memory:');
    ensureDoctrineJudgmentsTable(db);
  });

  afterEach(() => {
    db.close();
  });

  it('集計が一致率・エスカレーション率・引用解決率・未突合件数を返す', () => {
    // covered + 一致
    insertJudgmentRow(db, judgment({ subject: 'A' }));
    setHumanDecision(db, { sessionId: 'session-1', subject: 'A' }, 'approve');
    // covered + 不一致
    insertJudgmentRow(db, judgment({ subject: 'B' }));
    setHumanDecision(db, { sessionId: 'session-1', subject: 'B' }, 'reject');
    // silent + escalate（一致率の分母外・エスカレーション）
    insertJudgmentRow(db, {
      ...judgment({ subject: 'C', judgment: 'escalate', coverage: 'silent' }),
      citations: [resolvedCitation(false)],
    });
    // covered + 未突合
    insertJudgmentRow(db, judgment({ subject: 'D' }));

    const metrics = getDoctrineAgreementDirect(db);
    expect(metrics.total).toBe(4);
    expect(metrics.decided).toBe(2);
    expect(metrics.pending).toBe(2);
    expect(metrics.agreementRate).toBe(0.5);
    expect(metrics.escalationRate).toBe(0.25);
    // 引用 4 件中 3 件解決（A/B/D が resolved、C が未解決）
    expect(metrics.citationResolutionRate).toBe(0.75);
  });

  it('canon 接地率は covered 判断のうち canon 引用を持つ割合（DCT-3）', () => {
    // covered + canon 引用
    insertJudgmentRow(db, judgment({ subject: 'canon 接地' }));
    // covered + draft 引用のみ（未承認条項を根拠にした判断）
    insertJudgmentRow(db, {
      ...judgment({ subject: 'draft 接地' }),
      citations: [resolvedCitation(true, 'draft')],
    });
    // silent（covered ではないため分母外）
    insertJudgmentRow(db, {
      ...judgment({ subject: 'escalate', judgment: 'escalate', coverage: 'silent' }),
      citations: [],
    });

    const metrics = getDoctrineAgreementDirect(db);
    expect(metrics.canonGroundedRate).toBe(0.5);
  });

  it('明文規約（canon_by_document）の引用も canon 接地として数える', () => {
    insertJudgmentRow(db, {
      ...judgment({ subject: 'CLAUDE.md 接地' }),
      citations: [resolvedCitation(true, 'canon_by_document')],
    });
    expect(getDoctrineAgreementDirect(db).canonGroundedRate).toBe(1);
  });

  it('承認状態を持たない旧レコードは canon 接地なしと数える', () => {
    insertJudgmentRow(db, judgment({ subject: '旧記録' }));
    // 本機能より前の citations_json（approval フィールドを持たない）を再現する
    db.prepare('UPDATE caravan_doctrine_judgments SET citations_json = ?').run(
      JSON.stringify([{ docPath: '/docs/x.md', section: 'a', quote: 'b', resolved: true, reason: 'ok' }]),
    );
    expect(getDoctrineAgreementDirect(db).canonGroundedRate).toBe(0);
  });

  it('ゲート判定を保存し、代行可能率を集計する（DCT-10〜12）', () => {
    insertJudgmentRow(db, {
      ...judgment({ subject: '代行可' }),
      gate: { verdict: 'delegable', reasons: [] },
    });
    insertJudgmentRow(db, {
      ...judgment({ subject: '代行不可' }),
      gate: { verdict: 'escalate', reasons: ['severity_high'] },
    });
    const row = db
      .prepare(`SELECT gate_verdict, gate_reasons_json FROM caravan_doctrine_judgments WHERE subject = ?`)
      .get('代行不可') as { gate_verdict: string; gate_reasons_json: string };
    expect(row.gate_verdict).toBe('escalate');
    expect(JSON.parse(row.gate_reasons_json)).toEqual(['severity_high']);
    expect(getDoctrineAgreementDirect(db).delegableRate).toBe(0.5);
  });

  it('ゲート未評価のレコードは代行可能率の分母から除く', () => {
    insertJudgmentRow(db, judgment({ subject: 'ゲートなし' }));
    expect(getDoctrineAgreementDirect(db).delegableRate).toBeNull();

    insertJudgmentRow(db, {
      ...judgment({ subject: 'ゲートあり' }),
      gate: { verdict: 'delegable', reasons: [] },
    });
    expect(getDoctrineAgreementDirect(db).delegableRate).toBe(1);
  });

  describe('代行（log.md の 承認（代行: 承認））の集計', () => {
    function delegableJudgment(subject: string): JudgmentRowInput {
      return { ...judgment({ subject }), gate: { verdict: 'delegable', reasons: [] } };
    }

    it('代行済みは未突合（pending）から外し、代行件数として数える', () => {
      insertJudgmentRow(db, delegableJudgment('代行済み'));
      insertJudgmentRow(db, judgment({ subject: '人待ち' }));
      setDelegated(db, { sessionId: 'session-1', subject: '代行済み' });

      const metrics = getDoctrineAgreementDirect(db);
      expect(metrics.total).toBe(2);
      expect(metrics.delegated).toBe(1);
      expect(metrics.pending).toBe(1);
    });

    it('代行後に人が抜き取り監査で判断すると一致率へ反映される', () => {
      insertJudgmentRow(db, delegableJudgment('抜き取り監査'));
      setDelegated(db, { sessionId: 'session-1', subject: '抜き取り監査' });
      setHumanDecision(db, { sessionId: 'session-1', subject: '抜き取り監査' }, 'reject');

      const metrics = getDoctrineAgreementDirect(db);
      expect(metrics.agreementRate).toBe(0);
      expect(metrics.delegated).toBe(1);
      expect(metrics.delegatedAudited).toBe(1);
      expect(metrics.pending).toBe(0);
      // decided は代行後の監査を含むため delegated と重なる。
      // `decided + pending = total` は成り立たない
      expect(
        metrics.decided + metrics.delegated - metrics.delegatedAudited + metrics.pending,
      ).toBe(metrics.total);
    });
  });

  it('gate 列を持たない旧スキーマの DB へ冪等に列追加する', () => {
    const legacy = new BetterSqlite3(':memory:');
    legacy.exec(`CREATE TABLE caravan_doctrine_judgments (
      id INTEGER PRIMARY KEY,
      session_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      agent_judgment TEXT NOT NULL,
      coverage TEXT NOT NULL,
      citations_json TEXT NOT NULL DEFAULT '[]',
      citation_count INTEGER NOT NULL DEFAULT 0,
      resolved_count INTEGER NOT NULL DEFAULT 0,
      human_decision TEXT,
      judged_at TEXT NOT NULL,
      decided_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (session_id, subject)
    )`);
    legacy
      .prepare(
        `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at)
         VALUES ('s', '旧行', 'approve', 'covered', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')`,
      )
      .run();

    ensureDoctrineJudgmentsTable(legacy);
    ensureDoctrineJudgmentsTable(legacy);

    const columns = (
      legacy.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(columns).toEqual(
      expect.arrayContaining(['gate_verdict', 'gate_reasons_json', 'delegated_at']),
    );
    // 新規 DB と移行 DB で列順まで一致させる（ALTER は必ず末尾へ足すため、CREATE 側も
    // 追加列を末尾に置く。食い違うと SELECT * の列位置が経路で変わる）
    const fresh = new BetterSqlite3(':memory:');
    ensureDoctrineJudgmentsTable(fresh);
    const freshColumns = (
      fresh.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(columns).toEqual(freshColumns);
    fresh.close();
    const rows = legacy
      .prepare(`SELECT subject, gate_verdict, delegated_at FROM caravan_doctrine_judgments`)
      .all();
    expect(rows).toEqual([{ subject: '旧行', gate_verdict: null, delegated_at: null }]);
    // 列名・列順だけでなく制約も見る。ALTER 側の CHECK 式が CREATE 側から
    // 剥がれると、移行 DB だけが不正な値を受理する状態になる
    expect(() =>
      legacy.exec(`UPDATE caravan_doctrine_judgments SET delegated_at = 'garbage'`),
    ).toThrow(/CHECK constraint failed/);
    legacy.close();
  });

  it('期間指定（since/until）で集計対象を絞れる', () => {
    insertJudgmentRow(db, { ...judgment({ subject: '過去' }), judgedAt: '2026-01-01T00:00:00.000Z' });
    insertJudgmentRow(db, { ...judgment({ subject: '現在' }), judgedAt: '2026-08-02T00:00:00.000Z' });
    const metrics = getDoctrineAgreementDirect(db, { since: '2026-06-01T00:00:00.000Z' });
    expect(metrics.total).toBe(1);
  });

  describe('listDoctrineJudgmentsBySession', () => {
    it('対象セッションの判断だけを judged_at 昇順で返す', () => {
      insertJudgmentRow(db, {
        ...judgment({ subject: '後' }),
        judgedAt: '2026-08-02T02:00:00.000Z',
      });
      insertJudgmentRow(db, {
        ...judgment({ subject: '先' }),
        judgedAt: '2026-08-02T01:00:00.000Z',
      });
      insertJudgmentRow(db, {
        ...judgment({ subject: '別セッション', sessionId: 'session-2' }),
      });

      const rows = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(rows.map((r) => r.subject)).toEqual(['先', '後']);
      expect(rows[0]?.sessionId).toBe('session-1');
    });

    it('log.md 由来の行（model_id・tool_name・action_scope が NULL）も読む', () => {
      insertJudgmentRow(db, { ...judgment(), instructionId: 'TASK-20261221-x' });

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row).toMatchObject({ instructionId: 'TASK-20261221-x', modelId: null, toolName: null, actionScope: null, gateInputs: null, parseError: null });
    });

    it('引用・ゲート判定・人の判断を復元する', () => {
      insertJudgmentRow(db, {
        ...judgment(),
        gate: { verdict: 'escalate', reasons: ['no_canon_citation'] },
      });
      setHumanDecision(db, { sessionId: 'session-1', subject: judgment().subject }, 'modified');

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row?.citations).toEqual([resolvedCitation()]);
      expect(row?.gateVerdict).toBe('escalate');
      expect(row?.gateReasons).toEqual(['no_canon_citation']);
      expect(row?.humanDecision).toBe('modified');
      expect(row?.decidedAt).not.toBeNull();
      expect(row?.parseError).toBeNull();
    });

    it('ゲート未評価の記録は verdict null・理由なしで返す', () => {
      insertJudgmentRow(db, judgment());

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row?.gateVerdict).toBeNull();
      expect(row?.gateReasons).toEqual([]);
      expect(row?.humanDecision).toBeNull();
    });

    it('配列でない citations_json はレコードを落とさず parseError を立てる', () => {
      // json_valid の CHECK は通るが形が違う値（外部書込・スキーマ変更の取りこぼし）。
      // JSON.parse は成功するため、パース可否だけの防御では素通りする
      insertJudgmentRow(db, judgment());
      db.prepare(
        `UPDATE caravan_doctrine_judgments SET citations_json = '"not-an-array"' WHERE session_id = ?`,
      ).run('session-1');

      const [row] = listDoctrineJudgmentsBySession(db, 'session-1');

      expect(row?.subject).toBe('doctrine-judgment 機能仕様書の What 承認');
      expect(row?.citations).toEqual([]);
      expect(row?.parseError).not.toBeNull();
    });

    it('不正な JSON を持つ旧 DB（CHECK なし）でもレコードを落とさない', () => {
      // 現行スキーマは json_valid の CHECK を持つが、CHECK 導入前に書かれた行は
      // 素通りしている可能性がある
      const legacy = new BetterSqlite3(':memory:');
      legacy.exec(`CREATE TABLE caravan_doctrine_judgments (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        agent_judgment TEXT NOT NULL,
        coverage TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        citation_count INTEGER NOT NULL DEFAULT 0,
        resolved_count INTEGER NOT NULL DEFAULT 0,
        human_decision TEXT,
        judged_at TEXT NOT NULL,
        decided_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (session_id, subject)
      )`);
      legacy
        .prepare(
          `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, citations_json, judged_at, created_at, updated_at)
           VALUES ('s', '旧行', 'approve', 'covered', '{壊れた JSON', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')`,
        )
        .run();

      const [row] = listDoctrineJudgmentsBySession(legacy, 's');

      expect(row?.subject).toBe('旧行');
      expect(row?.citations).toEqual([]);
      expect(row?.parseError).not.toBeNull();
      legacy.close();
    });

    it('判断が 0 件のセッションは空配列を返す（例外にしない）', () => {
      expect(listDoctrineJudgmentsBySession(db, 'session-none')).toEqual([]);
    });

    it('テーブルが無い DB では空配列を返す（提示のために作らない）', () => {
      const empty = new BetterSqlite3(':memory:');
      expect(listDoctrineJudgmentsBySession(empty, 'session-1')).toEqual([]);
      expect(
        empty
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
          .all('caravan_doctrine_judgments'),
      ).toEqual([]);
      empty.close();
    });

    it('gate 列が無い旧 DB でも列を追加せず NULL として読む', () => {
      const legacy = new BetterSqlite3(':memory:');
      legacy.exec(`CREATE TABLE caravan_doctrine_judgments (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        agent_judgment TEXT NOT NULL,
        coverage TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        citation_count INTEGER NOT NULL DEFAULT 0,
        resolved_count INTEGER NOT NULL DEFAULT 0,
        human_decision TEXT,
        judged_at TEXT NOT NULL,
        decided_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (session_id, subject)
      )`);
      legacy
        .prepare(
          `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at)
           VALUES ('s', '旧行', 'approve', 'covered', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')`,
        )
        .run();

      const [row] = listDoctrineJudgmentsBySession(legacy, 's');

      expect(row?.gateVerdict).toBeNull();
      expect(row?.gateReasons).toEqual([]);
      const columns = (
        legacy.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(columns).not.toContain('gate_verdict');
      legacy.close();
    });
  });
});
