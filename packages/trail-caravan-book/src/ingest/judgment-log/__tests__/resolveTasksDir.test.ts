import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  judgmentLogPathForTask,
  readDocsRootFromClaudeMd,
  resolveJudgmentLogTasksDir,
} from '../resolveTasksDir';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tasks-dir-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('resolveJudgmentLogTasksDir', () => {
  it('env を最優先にする', () => {
    expect(resolveJudgmentLogTasksDir({ gitRoot: dir, docsRoot: '/d', env: { MEMORY_CORE_JUDGMENT_LOG_DIR: '/x' } })).toBe('/x');
  });

  it('明示の docsRoot を CLAUDE.md より先に使う', () => {
    writeFileSync(join(dir, 'CLAUDE.md'), '- docsRoot: /from-claude\n');
    expect(resolveJudgmentLogTasksDir({ gitRoot: dir, docsRoot: '/d', env: {} })).toBe('/d/records/tasks');
  });

  it('CLAUDE.md の docsRoot 行を使い、相対パスは gitRoot 基準にする', () => {
    writeFileSync(join(dir, 'CLAUDE.md'), '# x\n- docsRoot: ./docs-repo\n');
    expect(resolveJudgmentLogTasksDir({ gitRoot: dir, env: {} })).toBe(join(dir, 'docs-repo', 'records', 'tasks'));
  });

  it('どれも無ければ <gitRoot>/docs へ落とす', () => {
    expect(resolveJudgmentLogTasksDir({ gitRoot: dir, docsRoot: '  ', env: {} })).toBe(join(dir, 'docs', 'records', 'tasks'));
    expect(readDocsRootFromClaudeMd(dir)).toBeNull();
  });
});

describe('judgmentLogPathForTask', () => {
  it('タスク ID から log.md のパスを作る', () => {
    expect(judgmentLogPathForTask('/t', 'TASK-20261221-judgment-log')).toBe('/t/TASK-20261221-judgment-log/log.md');
  });

  it.each(['TASK-2026-x', 'TASK-20261221-a/../../etc', 'TASK-20261221-..', 'foo', 'TASK-20261221-a b'])(
    '書式外の %s は null（tasksDir の外へ出さない）',
    (id) => {
      expect(judgmentLogPathForTask('/t', id)).toBeNull();
    },
  );
});
