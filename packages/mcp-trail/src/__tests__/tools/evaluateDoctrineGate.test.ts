import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  EvaluateDoctrineGateInputSchema,
  handleEvaluateDoctrineGate,
  type EvaluateDoctrineGateInput,
} from '../../tools/evaluateDoctrineGate';

// spec 31.trail/24 FR-JL-6〜8: ゲートは書き込みをせず、論点のラチェットはタスクの log.md を直接読んで判定する

const TASK = 'TASK-20261221-gate';
const SESSION = '723b42ec-67bc-4ad3-95ae-41581ae6dd68';
const SUBJECT = 'evaluate_doctrine_gate の What 承認';

let root: string;
let workspace: string;
let docsRoot: string;
let savedEnv: Record<string, string | undefined>;

function listTree(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? [full + '/', ...listTree(full)] : [`${full}:${statSync(full).size}`];
  });
}

function writeLog(body: string): string {
  const dir = join(docsRoot, 'records', 'tasks', TASK);
  mkdirSync(dir, { recursive: true });
  const logPath = join(dir, 'log.md');
  writeFileSync(logPath, body);
  return logPath;
}

function block(time: string, items: string): string {
  return `## 2026-12-21 ${time} 判断ログ\n\nセッション ID: ${SESSION}（時刻は UTC）\n\n${items}\n\n`;
}

function input(overrides: Partial<EvaluateDoctrineGateInput> = {}): EvaluateDoctrineGateInput {
  return EvaluateDoctrineGateInputSchema.parse({
    task_id: TASK,
    subject: SUBJECT,
    judgment: 'approve',
    coverage: 'covered',
    citations: [{ doc_path: join(workspace, 'CLAUDE.md'), section: 'docsRoot', quote: '判断の規範' }],
    target_paths: [join(workspace, 'packages/x/src/a.ts')],
    severity: 'low',
    operation_kind: 'code_change',
    underspecified_points: [],
    workspacePath: workspace,
    ...overrides,
  });
}

beforeEach(() => {
  savedEnv = {
    MEMORY_CORE_JUDGMENT_LOG_DIR: process.env['MEMORY_CORE_JUDGMENT_LOG_DIR'],
    TRAIL_HOME: process.env['TRAIL_HOME'],
  };
  delete process.env['MEMORY_CORE_JUDGMENT_LOG_DIR'];
  root = mkdtempSync(join(tmpdir(), 'evaluate-gate-'));
  workspace = join(root, 'ws');
  docsRoot = join(root, 'docs');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(docsRoot, { recursive: true });
  process.env['TRAIL_HOME'] = join(workspace, '.anytime', 'trail');
  writeFileSync(join(workspace, 'CLAUDE.md'), `# x\n\n- docsRoot: ${docsRoot}\n- 判断の規範はここに書く。\n`);
});

afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(root, { recursive: true, force: true });
});

describe('handleEvaluateDoctrineGate', () => {
  it('log.md があり条件を満たせば delegable を返し、何も書かない', async () => {
    const logPath = writeLog(block('10:00', '- 目的: ゲートを作る'));
    const before = listTree(root);

    const result = await handleEvaluateDoctrineGate(input());

    expect(result.gate).toEqual({ verdict: 'delegable', reasons: [] });
    expect(result.canDelegate).toBe(true);
    expect(result.logPath).toBe(logPath);
    expect(result.logFound).toBe(true);
    expect(result.citations).toEqual([
      expect.objectContaining({ resolved: true, approval: 'canon_by_document' }),
    ]);
    // DB（caravan-book.db・activity.db）を作らず、log.md も書き換えない
    expect(listTree(root)).toEqual(before);
  });

  it('タスクの log.md が無ければ task_log_missing で escalate し、ディレクトリも作らない', async () => {
    const before = listTree(root);

    const result = await handleEvaluateDoctrineGate(input());

    expect(result.gate).toEqual({ verdict: 'escalate', reasons: ['task_log_missing'] });
    expect(result.logFound).toBe(false);
    expect(result.canDelegate).toBe(false);
    expect(listTree(root)).toEqual(before);
  });

  it('前の承認で申告した論点を落とした申告は和集合に直し、落とした論点を報告する（DCT-19 ラチェット）', async () => {
    writeLog(
      block(
        '10:00',
        `- 承認: ${SUBJECT}（人: 差し戻し）。論点が残る\n  - 論点: 置き場所\n  - 論点: 命名`,
      ),
    );

    const result = await handleEvaluateDoctrineGate(input({ underspecified_points: ['命名'] }));

    expect(result.effectiveUnderspecifiedPoints).toEqual(['命名', '置き場所']);
    expect(result.droppedPoints).toEqual(['置き場所']);
    expect(result.gate).toEqual({ verdict: 'escalate', reasons: ['underspecified_instruction'] });
  });

  it('log.md で回答された論点は解消済みとして数え、全論点が解消なら delegable', async () => {
    writeLog(
      block('10:00', `- 承認: ${SUBJECT}（人: 差し戻し）。論点が残る\n  - 論点: 置き場所`) +
        block('11:00', `- 承認: ${SUBJECT}（人: 修正して承認）。答えた\n  - 論点: 置き場所 → packages/mcp-trail`),
    );

    const result = await handleEvaluateDoctrineGate(input({ underspecified_points: [] }));

    expect(result.effectiveUnderspecifiedPoints).toEqual(['置き場所']);
    expect(result.resolvedPoints).toEqual(['置き場所']);
    expect(result.droppedPoints).toEqual(['置き場所']);
    expect(result.gate.verdict).toBe('delegable');
  });

  it('別の主題の論点はラチェットに入れない', async () => {
    writeLog(block('10:00', '- 承認: 別の主題（人: 差し戻し）。x\n  - 論点: 無関係'));

    const result = await handleEvaluateDoctrineGate(input());

    expect(result.effectiveUnderspecifiedPoints).toEqual([]);
    expect(result.gate.verdict).toBe('delegable');
  });

  it('論点を申告しなければ underspecified_unknown（省略を空の宣言にしない）', async () => {
    writeLog(block('10:00', '- 目的: x'));

    const result = await handleEvaluateDoctrineGate(input({ underspecified_points: undefined }));

    expect(result.gate).toEqual({ verdict: 'escalate', reasons: ['underspecified_unknown'] });
    expect(result.effectiveUnderspecifiedPoints).toBeNull();
  });

  it('delegable でも判断が approve でなければ代行しない', async () => {
    writeLog(block('10:00', '- 目的: x'));

    const result = await handleEvaluateDoctrineGate(input({ judgment: 'reject' }));

    expect(result.gate.verdict).toBe('delegable');
    expect(result.canDelegate).toBe(false);
    expect(result.howToRecord).toContain('（人: <承認 | 修正して承認 | 差し戻し>）');
  });

  it('howToRecord は代行時に承認（代行: 承認）と引用・規範版の雛形を示す', async () => {
    writeLog(block('10:00', '- 目的: x'));

    const result = await handleEvaluateDoctrineGate(input());

    expect(result.howToRecord).toContain(`- 承認: ${SUBJECT}（代行: 承認）`);
    expect(result.howToRecord).toContain('  - ゲート: delegable');
    expect(result.howToRecord).toContain(`  - 引用: ${join(workspace, 'CLAUDE.md')} §docsRoot 「判断の規範」`);
    expect(result.howToRecord).toContain('  - 規範版: ');
    expect(result.howToRecord).toContain(result.logPath ?? '');
  });

  it('入力スキーマは書式外の task_id を拒否する（tasksDir の外を読ませない）', () => {
    expect(() => input({ task_id: '../../etc' })).toThrow();
    expect(() => input({ task_id: 'TASK-20261221-a/../../x' })).toThrow();
  });
});
