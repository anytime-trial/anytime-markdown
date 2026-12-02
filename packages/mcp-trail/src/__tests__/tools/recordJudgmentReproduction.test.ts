import BetterSqlite3 from 'better-sqlite3';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { handleRecordDoctrineJudgment } from '../../tools/recordDoctrineJudgment';
import { handleRecordHumanDecision } from '../../tools/recordHumanDecision';
import { gitBlobHash } from '../../doctrine/doctrineVersions';

// K5: ツールの入口から、ゲートへの申告・モデル・規範の版・人の理由が判定行に残ることを確かめる

describe('record_doctrine_judgment / record_human_decision の再現用の列（K5）', () => {
  let home: string;
  let docPath: string;
  const savedTrailHome = process.env.TRAIL_HOME;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'k5-judgment-'));
    fs.mkdirSync(path.join(home, 'db'));
    // resolveCaravanDbPathForWrite は activity.db の実在を「初期化済み」の印として見る
    fs.writeFileSync(path.join(home, 'db', 'activity.db'), '');
    process.env.TRAIL_HOME = home;
    docPath = path.join(home, 'doctrine.md');
    fs.writeFileSync(docPath, '# 規範\n\n記録は fail-open とする。\n');
  });

  afterEach(() => {
    if (savedTrailHome === undefined) delete process.env.TRAIL_HOME;
    else process.env.TRAIL_HOME = savedTrailHome;
    fs.rmSync(home, { recursive: true, force: true });
  });

  function readRow(): Record<string, unknown> {
    const db = new BetterSqlite3(path.join(home, 'db', 'caravan-book.db'), { readonly: true });
    try {
      return db
        .prepare(
          `SELECT gate_inputs_json, model_id, doctrine_versions_json, human_reason, human_premises_json
             FROM caravan_doctrine_judgments`,
        )
        .get() as Record<string, unknown>;
    } finally {
      db.close();
    }
  }

  it('申告・モデル・記録時点の文書の版を保存し、人の理由と前提を後から足せる', async () => {
    const recorded = await handleRecordDoctrineJudgment({
      session_id: 'session-k5',
      subject: 'K5 の What 承認',
      judgment: 'approve',
      coverage: 'covered',
      citations: [{ doc_path: docPath, section: '規範', quote: '記録は fail-open とする。' }],
      target_paths: ['/repo/a.ts'],
      severity: 'high',
      operation_kind: 'persistent_data_write',
      underspecified_points: [],
      model_id: 'claude-opus-5-5',
    });
    // 記録の後で文書が書き換わっても、保存済みの版は記録時点のまま
    const blobAtRecord = gitBlobHash(fs.readFileSync(docPath));
    fs.appendFileSync(docPath, '追記\n');

    await handleRecordHumanDecision({
      id: recorded.id,
      decision: 'approve',
      reason: '推奨案で進める',
      premises: ['列は任意'],
    });

    const row = readRow();
    // 相互レビュー（Codex #1）: ゲートは 3 項目のほかに、未確定論点の申告と ODD の解決結果にも依存する
    const gateInputs = JSON.parse(String(row.gate_inputs_json));
    expect(gateInputs).toMatchObject({
      target_paths: ['/repo/a.ts'],
      severity: 'high',
      operation_kind: 'persistent_data_write',
      underspecified_points: [],
    });
    expect(['registry', 'derived', 'invalid']).toContain(gateInputs.odd.kind);
    expect(row.model_id).toBe('claude-opus-5-5');
    expect(JSON.parse(String(row.doctrine_versions_json))).toEqual([{ doc_path: docPath, blob: blobAtRecord }]);
    expect(row.human_reason).toBe('推奨案で進める');
    expect(JSON.parse(String(row.human_premises_json))).toEqual(['列は任意']);
  });

  it('申告を省いた項目は null として残し、model_id を省けば NULL のまま', async () => {
    await handleRecordDoctrineJudgment({
      session_id: 'session-k5',
      subject: '未申告',
      judgment: 'escalate',
      coverage: 'silent',
      citations: [],
    });
    const row = readRow();
    // 未申告の underspecified_points は null で残す（列 underspecified_points_json は [] に畳むため、
    // ゲートが区別する「未申告」と「空の宣言」をここで保つ）
    expect(JSON.parse(String(row.gate_inputs_json))).toMatchObject({
      target_paths: null,
      severity: null,
      operation_kind: null,
      underspecified_points: null,
    });
    expect(row.model_id).toBeNull();
    expect(JSON.parse(String(row.doctrine_versions_json))).toEqual([]);
  });
});
