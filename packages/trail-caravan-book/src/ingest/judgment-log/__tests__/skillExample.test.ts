import * as fs from 'node:fs';
import * as path from 'node:path';

import { deriveJudgmentLog } from '../deriveJudgmentLog';
import { parseJudgmentLog } from '../parseJudgmentLog';

// agent 拡張の anytime-dev-cycle の references/review-log.md は、レビュー結果を log.md に書く書式の例を示す。
// 例が取り込みの書式とずれると、例どおりに書いた記録が黙って落ちるため、実際に読んで確かめる。
// スキルの正本は別リポジトリ（anytime-agent）にあり、ここからは読めない。fixtures/review-log.md はその写しで、
// スキルの側で例を変えたら写しも差し替える。

const REVIEW_LOG_MD = path.resolve(__dirname, 'fixtures/review-log.md');

function readExample(): string {
  const example = /```markdown\n([\s\S]*?)```/.exec(fs.readFileSync(REVIEW_LOG_MD, 'utf8'))?.[1];
  if (example === undefined) throw new Error('review-log.md に書式の例がありません');
  return example;
}

describe('anytime-dev-cycle review-log.md の書式の例', () => {
  const parsed = parseJudgmentLog(readExample(), '/docs/records/tasks/TASK-20261222-x/log.md');
  const derived = deriveJudgmentLog(parsed, { indexSummary: null });

  it('警告なしで全行を取り込める', () => {
    expect(parsed.warnings).toEqual([]);
    expect(derived?.warnings).toEqual([]);
    expect(derived?.entries.map((e) => e.label)).toEqual(['決定', '却下', '残り', 'レビュー対処']);
  });

  it('レビュー対処から指摘 ID とコミットを読める', () => {
    expect(derived?.reviewAddresses).toEqual([
      expect.objectContaining({ findingId: '0123456789abcdef', commitSha: 'abc1234' }),
    ]);
  });
});
