import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../src/db/migrations/runner';
import { parseReviewDoc } from '../../src/ingest/review/parseReviewDoc';
import { upsertReviewDoc } from '../../src/ingest/review/persist';
import { noopLogger } from '../../src/logger';
import {
  applyRecoveredCategories,
  findRecoverableCategories,
} from '../../src/maintenance/recoverInferredCategories';

const AT = '2026-01-01T00:00:00.000Z';
const REL = 'review/a.ja.md';

const section = (n: number, title: string, category: string | null, problem: string): string =>
  [
    `### ${n}. ${title}`,
    '',
    '- **重大度**: warn',
    ...(category === null ? [] : [`- **カテゴリ**: ${category}`]),
    '- **対象**: `packages/x/src/a.ts:1`',
    '',
    `**問題:** ${problem}`,
    '',
    '**提案:** 直す',
    '',
  ].join('\n');

const doc = (...sections: string[]): string =>
  ['---', 'title: "t"', 'date: "2026-01-01"', 'type: "review"', 'lang: "ja"', '---', '', '# t', '', ...sections].join('\n');

describe('recoverInferredCategories', () => {
  let db: BetterSqlite3CaravanDb;
  let docsRoot: string;

  const ingest = (content: string): void => {
    const parsed = parseReviewDoc({ rel_path: REL, content });
    if (parsed === null) throw new Error('review doc として解析できない');
    upsertReviewDoc(db, parsed, REL, 'h', AT, noopLogger);
    db.run(`UPDATE caravan_review_findings SET category = 'perf', category_inferred_by = 'llm'`);
  };
  const stored = (): readonly (readonly unknown[])[] =>
    db.exec('SELECT category, category_inferred_by FROM caravan_review_findings ORDER BY finding_index')[0]?.values ?? [];

  beforeEach(() => {
    docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recover-categories-'));
    fs.mkdirSync(path.join(docsRoot, 'review'));
    db = BetterSqlite3CaravanDb.openInCaravan();
    runMigrations(db);
    db.execMany(`
      ATTACH DATABASE ':memory:' AS trail;
      CREATE TABLE trail.activity_messages (uuid TEXT, session_id TEXT, type TEXT, timestamp TEXT,
        text_content TEXT, tool_calls TEXT, subagent_type TEXT, skill TEXT);
    `);
  });
  afterEach(() => {
    db.close();
    fs.rmSync(docsRoot, { recursive: true, force: true });
  });

  test('原文に明示されたカテゴリへ戻し、明示の無い指摘は推論のまま残す', () => {
    const content = doc(section(1, 'あいう', 'logic', '一つ目'), section(2, 'かきく', null, '二つ目'));
    ingest(content);
    fs.writeFileSync(path.join(docsRoot, REL), content);

    const recovered = findRecoverableCategories({ db, docsRoot });
    expect(stored()).toEqual([['perf', 'llm'], ['perf', 'llm']]);
    applyRecoveredCategories(db, recovered);
    expect(stored()).toEqual([['logic', ''], ['perf', 'llm']]);
  });

  test('取り込み後に原文が変わり番号がずれた指摘には当てない', () => {
    ingest(doc(section(1, 'あいう', 'logic', '一つ目')));
    fs.writeFileSync(path.join(docsRoot, REL), doc(section(1, 'さしす', 'security', '差し込まれた指摘')));
    expect(findRecoverableCategories({ db, docsRoot })).toEqual([]);
  });

  test('原文が無ければ失敗として記録し、復元しない', () => {
    ingest(doc(section(1, 'あいう', 'logic', '一つ目')));
    const error = jest.fn();
    expect(findRecoverableCategories({ db, docsRoot, logger: { ...noopLogger, error } })).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });
});
