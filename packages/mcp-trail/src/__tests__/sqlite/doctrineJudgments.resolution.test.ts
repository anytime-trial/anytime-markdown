// DCT-19「未確定論点の解消経路」の読み手側。解消は判断ログ（log.md）の `論点: <点> → <回答>` から
// 取り込みが caravan_doctrine_point_resolutions に書く（書き込みの規則は trail-caravan-book 側のテスト）。
// ここでは、全論点解消済みの判断が agreementRate の分母へ戻り、instructionGapRate は従来どおり
// 申告非空を数え、underspecifiedResolved が件数を返すことを検査する。

import BetterSqlite3, { type Database } from 'better-sqlite3';
import {
  ensureDoctrineJudgmentsTable,
  getDoctrineAgreementDirect,
  listDoctrineJudgmentsBySession,
} from '../../sqlite/doctrineJudgments';
import type { ResolvedCitation } from '../../doctrine/resolveCitations';
import { insertJudgmentRow, insertPointResolution, setHumanDecision, type JudgmentRowInput } from '../helpers/judgmentFixtures';

function citation(): ResolvedCitation {
  return {
    docPath: '/docs/spec/92.doctrine/principles.ja.md',
    section: 'エラー処理',
    quote: 'ゲートは fail-closed、記録は fail-open とする。',
    resolved: true,
    reason: 'ok',
    approval: 'canon',
  };
}

function judgment(overrides: Partial<JudgmentRowInput> = {}): JudgmentRowInput {
  return {
    sessionId: 'session-1',
    subject: '何かの What 承認',
    judgment: 'approve',
    coverage: 'covered',
    citations: [citation()],
    underspecifiedPoints: ['論点A', '論点B'],
    ...overrides,
  };
}

describe('doctrine judgments: point resolutions (DCT-19)', () => {
  let db: Database;

  beforeEach(() => {
    db = new BetterSqlite3(':memory:');
    db.pragma('foreign_keys = ON');
    ensureDoctrineJudgmentsTable(db);
  });

  afterEach(() => {
    db.close();
  });

  it('listDoctrineJudgmentsBySession が解消記録（論点・回答）を返す', () => {
    const id = insertJudgmentRow(db, judgment());
    insertPointResolution(db, id, '論点A', '回答A');
    const views = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(views[0]?.pointResolutions).toEqual([
      expect.objectContaining({ point: '論点A', answer: '回答A' }),
    ]);
  });

  describe('集計への反映', () => {
    it('全論点解消済みの判断は agreementRate の分母へ戻る', () => {
      const id = insertJudgmentRow(db, judgment());
      insertPointResolution(db, id, '論点A', '回答A');
      insertPointResolution(db, id, '論点B', '回答B');
      setHumanDecision(db, { sessionId: 'session-1', subject: judgment().subject }, 'approve');
      const metrics = getDoctrineAgreementDirect(db);
      // 解消済みでなければ分母 0 で null になる（DCT-14 の従来動作）。1.0 は分母復帰の証拠
      expect(metrics.agreementRate).toBe(1);
      expect(metrics.underspecifiedResolved).toBe(1);
    });

    it('未解消の論点が残る判断は従来どおり分母から外れる', () => {
      const id = insertJudgmentRow(db, judgment());
      insertPointResolution(db, id, '論点A', '回答A');
      setHumanDecision(db, { sessionId: 'session-1', subject: judgment().subject }, 'approve');
      const metrics = getDoctrineAgreementDirect(db);
      expect(metrics.agreementRate).toBeNull();
      expect(metrics.underspecifiedResolved).toBe(0);
    });

    it('instructionGapRate は解消後も申告非空を数える（指示が不足していた事実は変わらない）', () => {
      const id = insertJudgmentRow(db, judgment());
      insertPointResolution(db, id, '論点A', '回答A');
      insertPointResolution(db, id, '論点B', '回答B');
      const metrics = getDoctrineAgreementDirect(db);
      expect(metrics.instructionGapRate).toBe(1);
      expect(metrics.underspecified).toBe(1);
    });
  });
});
