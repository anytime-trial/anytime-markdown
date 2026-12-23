const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  ArgumentError,
  parseArgs,
  checkPaths,
  findOverlaps,
  findUncoveredTests,
  recommendTimeoutSeconds,
  runBaseline,
  evaluateContract,
} = require('./delegation-contract-check.cjs');

describe('parseArgs', () => {
  it('必須値とオプションを読み取り、対象と禁止範囲の空要素を除く', () => {
    expect(parseArgs([
      '--paths', ' src/a.js, ,src/b.js ', '--verify', 'npm test', '--forbid', ' dist, ,docs ',
      '--wall', '12.5', '--run-verify', '--workspace', 'repo', '--json',
    ])).toEqual({
      paths: ['src/a.js', 'src/b.js'], forbid: ['dist', 'docs'], verify: 'npm test',
      wallMinutes: 12.5, runVerify: true, workspace: path.resolve('repo'), json: true,
    });
  });

  it('省略可能な値に既定値を使う', () => {
    expect(parseArgs(['--paths', 'src', '--verify', 'npm test'])).toEqual({
      paths: ['src'], verify: 'npm test', forbid: [], wallMinutes: null,
      runVerify: false, workspace: process.cwd(), json: false,
    });
  });

  it.each([
    [['--verify', 'npm test']],
    [['--paths', 'src']],
    [['--paths', ' , ', '--verify', 'npm test']],
    [['--paths', 'src', '--verify', '  ']],
    [['--paths', 'src', '--verify', '--json']],
    ...['0', '-1', 'Infinity', 'abc', ' '].map((wall) => [
      ['--paths', 'src', '--verify', 'npm test', '--wall', wall],
    ]),
    [['--paths', 'src', '--verify', 'npm test', '--unknown']],
  ])('不正な引数を ArgumentError にする（%j）', (args) => {
    expect(() => parseArgs(args)).toThrow(ArgumentError);
  });
});

describe('findOverlaps', () => {
  it('正規化した同一パスと両方向の親子関係を検出する', () => {
    expect(findOverlaps(
      ['src/./foo/', 'lib', 'docs/sub/file.md', 'src/foobar'],
      ['src/foo', 'lib/nested', 'docs/sub/../sub'],
    )).toEqual([
      { path: 'src/./foo/', forbid: 'src/foo' },
      { path: 'lib', forbid: 'lib/nested' },
      { path: 'docs/sub/file.md', forbid: 'docs/sub/../sub' },
    ]);
    expect(findOverlaps(['src'], ['.'])).toEqual([{ path: 'src', forbid: '.' }]);
  });
});

describe('recommendTimeoutSeconds', () => {
  it.each([
    [1, 1200], [10, 1800], [30, 5400], [100, 5400], [null, 5400], [undefined, 5400],
  ])('見積り %s に対して %s 秒を返す', (wall, expected) => {
    expect(recommendTimeoutSeconds(wall)).toBe(expected);
  });
});

describe('runBaseline', () => {
  it('作業場所と実行設定を渡し、出力から空行を除いた末尾 5 行を返す', () => {
    const spawn = jest.fn(() => ({
      status: 3, signal: null, stdout: '1\n2\n\n3\n4\n', stderr: '5\r\n\r\n6\n',
    }));
    expect(runBaseline('検証', '/repo', { spawn })).toEqual({
      exitCode: 3, timedOut: false, tail: ['2', '3', '4', '5', '6'],
    });
    expect(spawn).toHaveBeenCalledWith('検証', expect.objectContaining({
      shell: true, cwd: '/repo', encoding: 'utf8', timeout: 600000,
    }));
  });

  it('タイムアウト時は終了コードを null にする', () => {
    const spawn = jest.fn(() => ({ error: { code: 'ETIMEDOUT' }, signal: 'SIGTERM', status: null }));
    expect(runBaseline('検証', '/repo', { spawn, timeoutMs: 123 })).toEqual({
      exitCode: null, timedOut: true, tail: [],
    });
    expect(spawn).toHaveBeenCalledWith('検証', expect.objectContaining({ timeout: 123 }));
  });

  it('タイムアウト以外の起動失敗とシグナル終了は、タイムアウトと呼ばず内容を返す', () => {
    const failed = jest.fn(() => ({ error: { code: 'ENOBUFS', message: 'maxBuffer exceeded' }, signal: 'SIGTERM', status: null }));
    expect(runBaseline('検証', '/repo', { spawn: failed })).toEqual({
      exitCode: null, timedOut: false, tail: [], failure: 'ENOBUFS: maxBuffer exceeded',
    });
    const killed = jest.fn(() => ({ signal: 'SIGKILL', status: null }));
    expect(runBaseline('検証', '/repo', { spawn: killed })).toEqual({
      exitCode: null, timedOut: false, tail: [], failure: 'シグナル SIGKILL で終了',
    });
  });

  it('1MB を超える出力でも、正常終了を正常終了として返す', () => {
    const big = `"${process.execPath}" -e "process.stdout.write('x\\n'.repeat(900000))"`;
    expect(runBaseline(big, process.cwd())).toMatchObject({ exitCode: 0, timedOut: false });
  });

  const posixIt = process.platform === 'win32' ? it.skip : it;
  posixIt('タイムアウトしたら、検証コマンドの孫プロセスも残さない', () => {
    const marker = `contract-check-orphan-${process.pid}`;
    const command = `"${process.execPath}" -e "setTimeout(()=>{}, 20000)" ${marker}; true`;
    expect(runBaseline(command, process.cwd(), { timeoutMs: 300 }).timedOut).toBe(true);
    const survivors = spawnSync('pgrep', ['-f', marker], { encoding: 'utf8' }).stdout.trim();
    expect(survivors).toBe('');
  });
});

describe('ワークスペースの検査', () => {
  let workspace;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'delegation-contract-check-'));
    fs.mkdirSync(path.join(workspace, 'src', '__tests__'), { recursive: true });
    for (const file of [
      'src/foo.tsx', 'src/foo.test.ts', 'src/foo.spec.mjs', 'src/__tests__/foo.test.cjs',
      'src/__tests__/foo.spec.jsx', 'src/foo.test.txt', 'src/other.test.ts', 'src/other.test.test.ts',
    ]) {
      fs.writeFileSync(path.join(workspace, file), '');
    }
    fs.mkdirSync(path.join(workspace, 'src', 'foo.spec.js'));
  });

  afterEach(() => fs.rmSync(workspace, { recursive: true, force: true }));

  it('実在、新規作成可能、親ディレクトリなしを区別する', () => {
    expect(checkPaths(['src/foo.tsx', 'src', 'src/new.ts', 'missing/new.ts', 'src/foo.tsx/new.ts'], workspace))
      .toEqual([
        { path: 'src/foo.tsx', status: 'exists' },
        { path: 'src', status: 'exists' },
        { path: 'src/new.ts', status: 'new' },
        { path: 'missing/new.ts', status: 'missing' },
        { path: 'src/foo.tsx/new.ts', status: 'missing' },
      ]);
  });

  it('未許可のテストファイルだけを相対パスで重複なく整列する', () => {
    expect(findUncoveredTests([
      'src/foo.tsx', './src/foo.tsx', 'src/foo.test.ts', 'src/other.test.ts', 'src/new.ts', 'src/foo.spec.js',
    ], workspace)).toEqual(['src/__tests__/foo.spec.jsx', 'src/__tests__/foo.test.cjs', 'src/foo.spec.mjs']);
  });

  it('許可に含まれるディレクトリ配下のテストを除く', () => {
    expect(findUncoveredTests(['src/foo.tsx', 'src/__tests__/'], workspace))
      .toEqual(['src/foo.spec.mjs', 'src/foo.test.ts']);
    expect(findUncoveredTests(['src/foo.tsx', 'src'], workspace)).toEqual([]);
  });

  it('実行不能・対象不在・禁止範囲の重なりをエラーにし、基準値を実行しない', () => {
    const run = jest.fn();
    const result = evaluateContract({
      paths: ['src', 'src/new.ts', 'missing/new.ts'], forbid: ['src/__tests__'], verify: 'npx tsc --noEmit -p missing/tsconfig.json',
      wallMinutes: null, runVerify: true, workspace,
    }, { runBaseline: run });
    expect(result).toMatchObject({ ok: false, baseline: null, timeoutSeconds: 5400 });
    expect(result.errors).toHaveLength(3);
    expect(result.errors.join('\n')).toContain('missing/new.ts');
    expect(result.errors.join('\n')).toContain('src/__tests__');
    expect(result.errors.join('\n')).toContain('実行不能');
    expect(result.lines.slice(0, 2)).toEqual(['[contract-check] NG', '  - 対象パス: 3 件（新規 1 件）']);
    expect(result.lines.at(-1)).toBe('  - timeout: 5400 秒（見積りなしのため上限）');
    expect(run).not.toHaveBeenCalled();
  });

  it('許可漏れと未検査は警告にし、契約を通す', () => {
    const result = evaluateContract({
      paths: ['src/foo.tsx', 'src/__tests__', 'src/foo.test.ts'], forbid: [], verify: 'node custom.cjs',
      wallMinutes: 10, runVerify: false, workspace,
    });
    expect(result).toMatchObject({ ok: true, errors: [], baseline: null, timeoutSeconds: 1800 });
    expect(result.warnings).toEqual([
      expect.stringMatching(/許可漏れの候補.*src\/foo\.spec\.mjs/),
      expect.stringMatching(/未検査.*--run-verify/),
    ]);
    expect(result.lines).toEqual([
      '[contract-check] OK', '  - 対象パス: 3 件（新規 0 件）',
      ...result.warnings.map((message) => `  - 警告: ${message}`),
      '  - timeout: 1800 秒（見積り 10 分の 3 倍。下限 20 分・上限 90 分）',
    ]);
  });

  it('基準値の失敗は警告とし、最後の出力行を表示する', () => {
    const baseline = { exitCode: 7, timedOut: false, tail: ['途中', '末尾'] };
    const run = jest.fn(() => baseline);
    const result = evaluateContract({
      paths: ['src'], forbid: [], verify: 'node custom.cjs', runVerify: true, workspace,
    }, { runBaseline: run });
    expect(run).toHaveBeenCalledWith('node custom.cjs', workspace);
    expect(result).toMatchObject({ ok: true, errors: [], baseline });
    expect(result.warnings).toEqual([
      expect.stringMatching(/着手前から失敗.*exit=7.*検証コマンドを直すか、基準値を委任プロンプトに書く/),
    ]);
    expect(result.lines).toContain('  - 基準値: exit=7 — 末尾');
  });

  it('基準値のタイムアウトはエラーにする', () => {
    const baseline = { exitCode: null, timedOut: true, tail: [] };
    const result = evaluateContract({
      paths: ['src'], forbid: [], verify: 'node custom.cjs', runVerify: true, workspace,
    }, { runBaseline: () => baseline });
    expect(result).toMatchObject({
      ok: false, errors: [expect.stringContaining('タイムアウト')], warnings: [], baseline,
    });
    expect(result.lines).toContain('  - 基準値: exit=null — 出力なし');
  });

  it.each([
    [['--paths', 'src', '--verify', 'node custom.cjs'], 0, '[contract-check] OK'],
    [['--paths', 'none/foo', '--verify', 'node custom.cjs'], 1, '[contract-check] NG'],
    [['--paths', 'src'], 2, ''],
  ])('CLI の終了コードとテキスト出力を返す（%j）', (args, code, headline) => {
    const result = spawnSync(process.execPath, [
      path.join(__dirname, 'delegation-contract-check.cjs'), '--workspace', workspace, ...args,
    ], { encoding: 'utf8' });
    expect(result.status).toBe(code);
    expect(result.stdout.split('\n')[0]).toBe(headline);
    if (code === 2) expect(result.stderr).toContain('--verify は必須です');
    else expect(result.stderr).toBe('');
  });

  it('CLI は --json 指定時に評価結果を出力する', () => {
    const result = spawnSync(process.execPath, [
      path.join(__dirname, 'delegation-contract-check.cjs'), '--workspace', workspace,
      '--paths', 'src', '--verify', 'npx jest src/foo.test.ts', '--json',
    ], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: true, errors: [], warnings: [], baseline: null, lines: expect.arrayContaining(['[contract-check] OK']),
    });
  });
});
