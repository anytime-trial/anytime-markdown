import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  commitMemoryChanges,
  listMemoryStores,
  listMemoryVersions,
  memoryRestoreCommand,
  type MemoryStore,
} from '../memoryHistory';

describe('memoryHistory', () => {
  let projects: string;
  let store: MemoryStore;
  const file = (name: string): string => join(store.memoryDir, name);

  beforeEach(() => {
    projects = mkdtempSync(join(tmpdir(), 'memory-history-'));
    mkdirSync(join(projects, '-work', 'memory'), { recursive: true });
    mkdirSync(join(projects, '-no-memory'));
    [store] = listMemoryStores(projects);
  });
  afterEach(() => rmSync(projects, { recursive: true, force: true }));

  test('記憶を持つプロジェクトだけを対象にする', () => {
    expect(listMemoryStores(projects).map((s) => s.project)).toEqual(['-work']);
    expect(listMemoryStores(join(projects, 'missing'))).toEqual([]);
  });

  test('書き換えた記憶を、直前の版へ戻せる', async () => {
    writeFileSync(file("it's 記憶 a.md"), '正しい');
    expect((await commitMemoryChanges(store)).committed).toBe(1);
    writeFileSync(file("it's 記憶 a.md"), '誤り');
    writeFileSync(file('b.md'), 'b');
    expect((await commitMemoryChanges(store)).committed).toBe(2);

    const versions = await listMemoryVersions(store);
    expect(versions.map((v) => v.file).sort()).toEqual(['b.md', "it's 記憶 a.md", "it's 記憶 a.md"]);
    const previous = versions.filter((v) => v.file !== 'b.md')[1];
    execFileSync('bash', ['-c', memoryRestoreCommand(store, previous)], { cwd: tmpdir() });
    expect(readFileSync(file("it's 記憶 a.md"), 'utf8')).toBe('正しい');
    expect(readFileSync(file('b.md'), 'utf8')).toBe('b');
  });

  test('消した記憶を戻せる', async () => {
    writeFileSync(file('a.md'), '残したい');
    await commitMemoryChanges(store);
    rmSync(file('a.md'));
    expect((await commitMemoryChanges(store)).committed).toBe(1);
    const [version] = await listMemoryVersions(store);
    execFileSync('bash', ['-c', memoryRestoreCommand(store, version)]);
    expect(readFileSync(file('a.md'), 'utf8')).toBe('残したい');
  });

  test('変更が無ければコミットせず、memory/ の中には何も作らない', async () => {
    writeFileSync(file('a.md'), 'a');
    await commitMemoryChanges(store);
    expect(await commitMemoryChanges(store)).toEqual({ committed: 0, skipped: [] });
    expect(await listMemoryVersions(store)).toHaveLength(1);
    expect(existsSync(file('.git'))).toBe(false);
  });

  test('秘密情報を含むファイルは履歴に入れず、ほかは保存する', async () => {
    const key = ['sk', 'ant', 'abc123def456ghi789'].join('-');
    writeFileSync(file('a.md'), 'a');
    writeFileSync(file('leak.md'), key);
    const result = await commitMemoryChanges(store);
    expect(result.committed).toBe(1);
    expect(result.skipped).toEqual([{ file: 'leak.md', findings: [{ label: 'API キー（sk-）', line: 1 }] }]);
    expect((await listMemoryVersions(store)).map((v) => v.file)).toEqual(['a.md']);
  });

  test('GIT_DIR などの環境変数があっても、別のリポジトリへ書かない', async () => {
    const other = mkdtempSync(join(tmpdir(), 'other-repo-'));
    execFileSync('git', ['init', '--quiet', other]);
    process.env.GIT_DIR = join(other, '.git');
    try {
      writeFileSync(file('a.md'), 'a');
      await commitMemoryChanges(store);
    } finally {
      delete process.env.GIT_DIR;
    }
    expect(await listMemoryVersions(store)).toHaveLength(1);
    expect(existsSync(join(other, '.git', 'refs', 'heads', 'master'))).toBe(false);
    rmSync(other, { recursive: true, force: true });
  });
});
