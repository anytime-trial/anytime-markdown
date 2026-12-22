import * as fs from 'node:fs';
import * as path from 'node:path';

import { deriveJudgmentLog } from '../deriveJudgmentLog';
import { parseJudgmentLog } from '../parseJudgmentLog';

// agent 拡張の anytime-dev-cycle §2.4 は、レビュー結果を log.md に書く書式の例を示す。
// 例が取り込みの書式とずれると、例どおりに書いた記録が黙って落ちるため、実際に読んで確かめる。

const SKILL_MD = path.resolve(
  __dirname,
  '../../../../../vscode-agent-extension/skills/anytime-dev-cycle/SKILL.md',
);

function readExample(): string {
  // 例の中にも `## <日時>` の見出しがあるため、節の終わりは次の章（## 3.）で区切る。
  const section = /^### 2\.4\. [^\n]*\n([\s\S]*?)^## 3\. /m.exec(fs.readFileSync(SKILL_MD, 'utf8'))?.[1] ?? '';
  const example = /```markdown\n([\s\S]*?)```/.exec(section)?.[1];
  if (example === undefined) throw new Error('anytime-dev-cycle §2.4 に書式の例がありません');
  return example;
}

describe('anytime-dev-cycle §2.4 の書式の例', () => {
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
