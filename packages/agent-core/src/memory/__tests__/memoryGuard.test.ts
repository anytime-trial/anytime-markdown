import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateIndexLimit, evaluateMemoryWrite } from '../memoryGuard';
import { findSecrets, maskSecrets } from '../secretScan';

// 検出器の試験用のダミー。リポジトリの秘密情報検査に掛からないよう、実行時に組み立てる。
const DUMMY_KEY = ['sk', 'ant', 'api03', 'abc123def456ghi789'].join('-');

describe('findSecrets', () => {
  test.each([
    ['API キー', `key: ${DUMMY_KEY}`],
    ['AWS', `AKIA${'A1B2C3D4E5F6G7H8'}`],
    ['GitHub', `ghp_${'a1b2c3d4e5'.repeat(3)}`],
    ['Slack', `xoxb-${'1234567890'}-abc`],
    ['Bearer', `Authorization: Bearer ${'abc123'.repeat(5)}`],
    ['秘密鍵', `-----BEGIN RSA PRIVATE KEY-----\n${'MIIB'.repeat(8)}`],
    ['環境変数', '- `AUTH_SECRET=hunter2hunter2` を使う'],
  ])('%s を見つける', (_name, text) => {
    expect(findSecrets(text)).toHaveLength(1);
  });

  test.each([
    'authorization configuration はサーバー側で行う',
    'Bearer authentication-with-long-words を使う',
    'API_KEY=$ANTHROPIC_API_KEY',
    'API_KEY=<.env を参照>',
    'API_KEY=<see-dotenv-file>',
    'API_KEY=process.env.API_KEY',
    'MAX_OUTPUT_TOKENS=64000000',
    'AUTH_SECRET が要る',
    'E2E_TOKEN_PATH=/home/user1/token.json',
    '`AUTH_SECRET=test-secret-for-ci` を付ける',
    '`-----BEGIN PRIVATE KEY-----` で始まるファイル',
    'task-sk-learn-something-long-name',
    '[[worktree-npm-ci-through-symlink]] 6ef4972edb22d9784e6164d8c14fd71c0aa9',
  ])('普通の文章は検出しない: %s', (text) => {
    expect(findSecrets(text)).toEqual([]);
  });

  test.each([
    'cd app && AUTH_SECRET=hunter2hunter2 npm test',
    `AIza${'a1B2c'.repeat(7)}`,
    `github_pat_${'a1b2c3d4e5'.repeat(3)}`,
    `-----BEGIN PRIVATE KEY-----\n${'MIIB'.repeat(8)}\n${'QUJD'.repeat(8)}\n`,
    `${DUMMY_KEY} と ${DUMMY_KEY}`,
  ])('見つけたものはすべて伏せる: %s', (text) => {
    const masked = maskSecrets(`前 ${text} 後`);
    expect(findSecrets(masked)).toEqual([]);
    expect(masked).not.toMatch(/hunter2|a1B2c|a1b2c3|QUJD|abc123def/);
    expect(masked).toMatch(/^前 .*\[REDACTED\]/s);
    expect(masked.endsWith('後')).toBe(true);
  });

  test('行番号を返し、値は含めない', () => {
    const findings = findSecrets(`a\nb\n${DUMMY_KEY}`);
    expect(findings).toEqual([{ label: 'API キー（sk-）', line: 3 }]);
  });

  test('長い入力でも短時間で終わる', () => {
    const started = Date.now();
    findSecrets(`${'A'.repeat(200_000)}\n${'bearer '.repeat(20_000)}\n${'eyJ'.repeat(50_000)}`);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('evaluateMemoryWrite', () => {
  const home = '/home/someone';
  const memory = `${home}/.claude/projects/-work/memory/note.md`;
  const taskLog = '/docs/records/tasks/CHG-1/log.md';

  test.each([
    ['Write', memory, { content: DUMMY_KEY }],
    ['Edit', memory, { old_string: 'x', new_string: DUMMY_KEY }],
    ['MultiEdit', memory, { edits: [{ new_string: 'ok' }, { new_string: DUMMY_KEY }] }],
    ['タスクの記録', taskLog, { content: DUMMY_KEY }],
    ['パスに .. を含む', `${home}/.claude/projects/-work/x/../memory/note.md`, { content: DUMMY_KEY }],
  ])('%s: 秘密情報を拒否し、理由に値を含めない', (_name, file_path, rest) => {
    const reason = evaluateMemoryWrite({ file_path, ...rest }, '/', home);
    expect(reason).toContain('API キー');
    expect(reason).not.toContain(DUMMY_KEY);
  });

  test('mcp-markdown の path と frontmatter も検査する', () => {
    expect(evaluateMemoryWrite({ path: taskLog, set: { excerpt: DUMMY_KEY } }, '/', home)).not.toBeNull();
  });

  test('秘密情報を消す編集は通す', () => {
    const input = { file_path: memory, old_string: DUMMY_KEY, new_string: '<.env を参照>' };
    expect(evaluateMemoryWrite(input, '/', home)).toBeNull();
  });

  test.each(['/work/src/a.test.ts', `${home}/.claude/projects/-work/session.jsonl`, '/docs/plan/log.md'])(
    '記憶でないファイルは対象にしない: %s',
    (file_path) => {
      expect(evaluateMemoryWrite({ file_path, content: DUMMY_KEY }, '/', home)).toBeNull();
    },
  );

  test.each([null, undefined, 'x', {}, { file_path: 1 }])('想定外の入力は通す: %p', (input) => {
    expect(evaluateMemoryWrite(input, '/', home)).toBeNull();
  });
});

describe('evaluateIndexLimit', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'memory-index-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (text: string): void => writeFileSync(join(dir, 'MEMORY.md'), text);

  test('索引が無ければ警告しない', () => {
    mkdirSync(join(dir, 'empty'));
    expect(evaluateIndexLimit(join(dir, 'empty'))).toBeNull();
  });

  test('行数の 80% を境に警告する', () => {
    write('a\n'.repeat(159));
    expect(evaluateIndexLimit(dir)).toBeNull();
    write('a\n'.repeat(160));
    expect(evaluateIndexLimit(dir)).toContain('160 行');
  });

  test('行数が少なくても、バイト数の 80% で警告する', () => {
    write('a'.repeat(19_999));
    expect(evaluateIndexLimit(dir)).toBeNull();
    write('あ'.repeat(6_667));
    expect(evaluateIndexLimit(dir)).toContain('20001 バイト');
  });
});
