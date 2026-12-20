import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  commitMemoryChanges,
  listMemoryStores,
  listMemoryVersions,
  memoryRestoreCommand,
  prepareMemoryRestore,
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

  test('記憶フォルダを丸ごと失っても、一覧に出て戻せる', async () => {
    writeFileSync(file('a.md'), '残したい');
    await commitMemoryChanges(store);
    rmSync(store.memoryDir, { recursive: true });

    expect(listMemoryStores(projects)).toEqual([store]);
    expect(await commitMemoryChanges(store)).toEqual({ committed: 0, skipped: [] });
    const [version] = await listMemoryVersions(store);
    prepareMemoryRestore(store);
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
    expect(result.skipped).toEqual([{ file: 'leak.md', reason: expect.stringContaining('1 行目 API キー') }]);
    expect((await listMemoryVersions(store)).map((v) => v.file)).toEqual(['a.md']);
  });

  test('検査した後に書き換えられても、検査した内容だけを保存する', async () => {
    writeFileSync(file('a.md'), '検査済み');
    const committing = commitMemoryChanges(store);
    // hash-object が終わる前から書き換え続け、どの時点で読み直されても検出できるようにする。
    const key = ['sk', 'ant', 'abc123def456ghi789'].join('-');
    const objects = join(store.gitDir, 'objects');
    const timer = setInterval(() => {
      const started = existsSync(objects) && execFileSync('find', [objects, '-type', 'f']).length > 0;
      if (started) writeFileSync(file('a.md'), key);
    }, 1);
    await committing;
    clearInterval(timer);
    expect(readFileSync(file('a.md'), 'utf8')).toBe(key); // 保存の途中で書き換わったこと
    const stored = execFileSync('git', [`--git-dir=${store.gitDir}`, 'show', 'HEAD:a.md'], { encoding: 'utf8' });
    expect(stored).toBe('検査済み');
  });

  test.each([true, false])('検査していない内容がステージされていても保存しない（保存済みの版: %s）', async (hasVersion) => {
    if (hasVersion) {
      writeFileSync(file('b.md'), 'b');
      await commitMemoryChanges(store);
    } else {
      execFileSync('git', [`--git-dir=${store.gitDir}`, `--work-tree=${store.memoryDir}`, 'init', '--quiet']);
    }
    writeFileSync(file('leak.md'), ['sk', 'ant', 'abc123def456ghi789'].join('-'));
    execFileSync('git', [`--git-dir=${store.gitDir}`, `--work-tree=${store.memoryDir}`, 'add', 'leak.md'], {
      cwd: store.memoryDir,
    });
    writeFileSync(file('a.md'), 'a');
    await commitMemoryChanges(store);
    const files = (await listMemoryVersions(store)).map((v) => v.file).sort();
    expect(files).toEqual(hasVersion ? ['a.md', 'b.md'] : ['a.md']);
  });

  test('まだ保存した版が無ければ、空の一覧を返す', async () => {
    await commitMemoryChanges(store);
    expect(await listMemoryVersions(store)).toEqual([]);
  });

  test('フォルダへのリンクや入れ子のリポジトリがあっても、ほかは保存する', async () => {
    writeFileSync(file('a.md'), 'a');
    symlinkSync(tmpdir(), file('link'));
    execFileSync('git', ['init', '--quiet', file('nested')]);
    execFileSync('git', [
      '-C', file('nested'), '-c', 'user.name=t', '-c', 'user.email=t@localhost',
      'commit', '--quiet', '--allow-empty', '-m', 'init',
    ]);
    const result = await commitMemoryChanges(store);
    expect(result.committed).toBe(1);
    expect(result.skipped.map((s) => s.file).sort()).toEqual(['link', 'nested/']);
  });

  test('ファイル名をパターンとして扱わず、改行も変えずに戻す', async () => {
    writeFileSync(file('note[1].md'), 'v1\n');
    writeFileSync(file('note1.md'), 'v1\n');
    await commitMemoryChanges(store);
    writeFileSync(file('note[1].md'), 'v2\n');
    writeFileSync(file('note1.md'), 'v2\n');
    const version = (await listMemoryVersions(store)).find((v) => v.file === 'note[1].md');
    if (!version) throw new Error('version not found');
    const config = join(projects, 'gitconfig');
    writeFileSync(config, '[core]\n\tautocrlf = true\n');
    execFileSync('bash', ['-c', memoryRestoreCommand(store, version)], {
      env: { ...process.env, GIT_CONFIG_GLOBAL: config },
    });
    expect(readFileSync(file('note[1].md'), 'utf8')).toBe('v1\n');
    expect(readFileSync(file('note1.md'), 'utf8')).toBe('v2\n');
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
