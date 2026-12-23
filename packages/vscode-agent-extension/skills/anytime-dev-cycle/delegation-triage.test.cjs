const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  ArgumentError,
  parseArgs,
  checkVerifyCommand,
  decideDelegation,
  formatLine,
} = require('./delegation-triage.cjs');

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'delegation-triage-test-'));
  const packageDir = path.join(root, 'packages', 'agent-dir');
  fs.mkdirSync(packageDir, { recursive: true });
  fs.writeFileSync(
    path.join(packageDir, 'package.json'),
    JSON.stringify({ name: 'anytime-agent', scripts: { compile: 'webpack', test: 'jest' } }),
  );
  fs.mkdirSync(path.join(root, 'tests'));
  fs.writeFileSync(path.join(root, 'tests', 'unit.test.cjs'), '');
  fs.writeFileSync(path.join(root, 'tsconfig.json'), '{}');
  return root;
}

function inputs(overrides = {}) {
  return {
    paths: ['a.ts'],
    files: 3,
    lines: 120,
    severity: 'low',
    verify: 'custom verify',
    interactiveDesign: null,
    workspace: process.cwd(),
    ...overrides,
  };
}

describe('parseArgs', () => {
  it('必須値と省略可能値を正規化し、severity の既定値を low にする', () => {
    const parsed = parseArgs(['--paths', 'a.ts, b.ts', '--files', '3', '--lines', '120']);
    expect(parsed).toMatchObject({
      paths: ['a.ts', 'b.ts'],
      files: 3,
      lines: 120,
      severity: 'low',
      verify: null,
      manualVerify: null,
      docOnly: null,
      interactiveDesign: null,
      json: false,
    });
  });

  it.each([
    [['--paths', 'a.ts', '--lines', '1'], '--files は必須です'],
    [['--paths', 'a.ts', '--files', 'x', '--lines', '1'], '--files は 0 以上の数値'],
    [['--paths', 'a.ts', '--files', '1', '--lines', '-1'], '--lines は 0 以上の数値'],
    [['--paths', 'a.ts', '--files', '1', '--lines', '1', '--severity', 'critical'], '--severity の値が不正'],
    [['--paths', 'a.ts', '--files', '1', '--lines', '1', '--wat'], '未知のオプション'],
  ])('必須値欠落・不正値・未知オプションを引数不備にする: %s', (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(ArgumentError);
    expect(() => parseArgs(argv)).toThrow(message);
  });

  it('--paths の未指定・空文字・空要素を空配列にする', () => {
    expect(parseArgs(['--files', '2', '--lines', '20']).paths).toEqual([]);
    expect(parseArgs(['--paths', '', '--files', '2', '--lines', '20']).paths).toEqual([]);
    expect(parseArgs(['--paths', ' , ', '--files', '2', '--lines', '20']).paths).toEqual([]);
  });
});

describe('checkVerifyCommand', () => {
  let workspace;

  beforeEach(() => {
    workspace = makeWorkspace();
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('npm script をディレクトリ名と package name の両方で検査する', () => {
    expect(checkVerifyCommand('npm run compile -w agent-dir', workspace)).toEqual({
      available: true,
      checked: true,
      status: 'ok',
    });
    expect(checkVerifyCommand('npm run compile -w anytime-agent', workspace)).toEqual({
      available: true,
      checked: true,
      status: 'ok',
    });
    expect(checkVerifyCommand('npm run missing -w anytime-agent', workspace)).toMatchObject({
      available: false,
      checked: true,
      status: 'ng',
    });
  });

  it('lifecycle 省略形（npm test -w <pkg>）も scripts で解決する', () => {
    expect(checkVerifyCommand('npm test -w anytime-agent', workspace)).toEqual({
      available: true,
      checked: true,
      status: 'ok',
    });
  });

  it('npm install -w <pkg> を script 名と誤読せず unchecked で通す', () => {
    expect(checkVerifyCommand('npm install -w anytime-agent', workspace)).toEqual({
      available: true,
      checked: false,
      status: 'unchecked',
    });
  });

  it('jest と tsc の対象パスの実在を workspace 起点で検査する', () => {
    expect(checkVerifyCommand('npx jest tests/unit.test.cjs', workspace).available).toBe(true);
    expect(checkVerifyCommand('npx tsc -p tsconfig.json', workspace).available).toBe(true);
    expect(checkVerifyCommand('npx tsc --noEmit -p missing.json', workspace)).toEqual({
      available: false,
      checked: true,
      status: 'ng',
    });
  });

  it('--workspace 形式（空白・=）も scripts で解決する', () => {
    for (const flag of ['--workspace anytime-agent', '--workspace=anytime-agent', '-w=anytime-agent']) {
      expect(checkVerifyCommand(`npm run compile ${flag}`, workspace).status).toBe('ok');
      expect(checkVerifyCommand(`npm run missing ${flag}`, workspace).status).toBe('ng');
    }
  });

  it('-- 以降の引数が付いていても scripts で解決する', () => {
    expect(checkVerifyCommand('npm test -w anytime-agent -- foo', workspace).status).toBe('ok');
  });

  it('cd <dir> && 付きは、移動先を起点に検査する', () => {
    expect(checkVerifyCommand('cd packages/agent-dir && npm test', workspace).status).toBe('ok');
    expect(checkVerifyCommand('cd packages/agent-dir && npm run missing', workspace).status).toBe('ng');
    expect(checkVerifyCommand('cd tests && npx jest unit.test.cjs', workspace).status).toBe('ok');
    expect(checkVerifyCommand('cd packages/none && npx jest x', workspace).status).toBe('ng');
  });

  it('-w にはディレクトリのパスも指定できる', () => {
    expect(checkVerifyCommand('npm test -w packages/agent-dir', workspace).status).toBe('ok');
    expect(checkVerifyCommand('npm test --workspace ./packages/agent-dir', workspace).status).toBe('ok');
    expect(checkVerifyCommand('npm test -w packages/none', workspace).status).toBe('ng');
  });

  it('jest の引数がフラグやテスト名のパターンなら、パスと見なさず unchecked にする', () => {
    for (const args of ['--coverage', '-c jest.config.js', 'rotation']) {
      expect(checkVerifyCommand(`npx jest ${args}`, workspace).status).toBe('unchecked');
    }
  });

  it('jest の引数が実在しなくても、パターンの可能性があるため ng と断定しない', () => {
    // jest の位置引数は正規表現で、「.」や「/」を含む有効なパターン（delegation.test・src/rotation）がある。
    for (const args of ['tests/missing.test.cjs', 'delegation.test --maxWorkers=1', 'src/rotation']) {
      expect(checkVerifyCommand(`npx jest ${args}`, workspace).status).toBe('unchecked');
    }
  });

  it('連結したコマンドは一部だけを見て ok にせず unchecked にする', () => {
    expect(checkVerifyCommand('npx jest tests/unit.test.cjs && node other.cjs', workspace).status).toBe('unchecked');
  });

  // リグレッション（マージ前レビュー指摘 1）: 対象パスの後ろに続くフラグまで
  // キャプチャすると、実在するファイルを不在と誤判定して E3 へ倒れる。
  it('対象パスの後ろにフラグが続いても実在するパスを ok と判定する', () => {
    expect(checkVerifyCommand('npx tsc -p tsconfig.json --noEmit', workspace)).toEqual({
      available: true,
      checked: true,
      status: 'ok',
    });
    expect(checkVerifyCommand('npx jest tests/unit.test.cjs --coverage', workspace)).toEqual({
      available: true,
      checked: true,
      status: 'ok',
    });
  });

  // リグレッション（マージ前レビュー指摘 2）: 破損した package.json を不在と同じ
  // 無言の null に潰さない（rules/code-quality.md §8 silent catch 禁止）。
  it('package.json が壊れていたらパスを添えて stderr へ出す', () => {
    fs.writeFileSync(path.join(workspace, 'packages', 'agent-dir', 'package.json'), '{ broken');
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(checkVerifyCommand('npm run compile -w agent-dir', workspace).available).toBe(false);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('package.json'));
    spy.mockRestore();
  });

  it('未指定は ng、認識不能な書式は unchecked で通過させる', () => {
    expect(checkVerifyCommand(null, workspace)).toEqual({
      available: false,
      checked: false,
      status: 'ng',
    });
    expect(checkVerifyCommand('node custom-check.cjs', workspace)).toEqual({
      available: true,
      checked: false,
      status: 'unchecked',
    });
  });
});

describe('decideDelegation', () => {
  it.each([
    ['E1', { severity: 'high', paths: [], verify: null, files: 0, lines: 0 }],
    ['E5', { paths: [], verify: null, files: 0, lines: 0 }],
    ['E3', { verify: null, manualVerify: '目視で確認する' }],
    ['E6', { verify: null, docOnly: '規約の改訂' }],
    ['E4', { interactiveDesign: '対話で API を決める' }],
    ['E2', { files: 1, lines: 19 }],
  ])('%s の除外分岐で main を選ぶ', (exclusion, overrides) => {
    expect(decideDelegation(inputs(overrides))).toMatchObject({ decision: 'main', exclusion });
  });

  it('除外なしでは codex を選び、境界 files=1 lines=20 は E2 にしない', () => {
    expect(decideDelegation(inputs({ files: 1, lines: 20 }))).toMatchObject({
      decision: 'codex',
      exclusion: null,
      verifyChecked: false,
      verifyStatus: 'unchecked',
    });
  });

  it('先に該当した E1 を採用し、verify を評価しない', () => {
    expect(decideDelegation(inputs({ severity: 'high', verify: null }))).toEqual({
      decision: 'main',
      exclusion: 'E1',
      verifyChecked: false,
      verifyStatus: 'unchecked',
    });
  });

  it('空文字の interactive-design は E4 にしない', () => {
    expect(decideDelegation(inputs({ interactiveDesign: '   ' })).decision).toBe('codex');
  });

  it.each([null, '  '])('検証も理由も無ければ引数エラーにする（%s）', (verify) => {
    expect(() => decideDelegation(inputs({ verify, manualVerify: ' ', docOnly: ' ' }))).toThrow(ArgumentError);
  });

  it('文書のみを人手試験より優先し、検証を調べない', () => {
    expect(decideDelegation(inputs({ docOnly: '規約の改訂', manualVerify: '目視' }))).toEqual({
      decision: 'main', exclusion: 'E6', verifyChecked: false, verifyStatus: 'unchecked',
    });
  });

  it('人手試験を検証コマンドより優先する', () => {
    const base = inputs({ manualVerify: '目視', verify: 'npx tsc -p missing.json' });
    const result = decideDelegation(base);
    expect(result).toEqual({ decision: 'main', exclusion: 'E3', verifyChecked: false, verifyStatus: 'manual' });
    expect(formatLine(result, base)).toBe('実行手段: main[E3] — 人手のみ試験（files=3 lines=120 severity=low verify=manual）');
  });

  it('実行不能な検証では E4 と E2 より先に再計画を選ぶ', () => {
    const base = inputs({ verify: 'npx tsc -p missing.json', interactiveDesign: '対話', files: 1, lines: 1 });
    const result = decideDelegation(base);
    expect(result).toEqual({ decision: 'replan', exclusion: 'E3', verifyChecked: true, verifyStatus: 'ng' });
    expect(formatLine(result, base)).toBe('実行手段: 未定[E3] — 検証手段が実行不能。段3 の分解停止条件へ戻る（files=1 lines=1 severity=low verify=ng）');
  });
});

describe('formatLine', () => {
  it('codex と main のルート宣言を指定書式で整形する', () => {
    const base = inputs();
    expect(
      formatLine(
        { decision: 'codex', exclusion: null, verifyStatus: 'ok' },
        base,
      ),
    ).toBe('実行手段: codex — 除外なし（files=3 lines=120 severity=low verify=ok）');
    expect(
      formatLine(
        { decision: 'main', exclusion: 'E2', verifyStatus: 'unchecked' },
        { ...base, files: 1, lines: 19 },
      ),
    ).toBe('実行手段: main[E2] — 小規模変更（files=1 lines=19 severity=low verify=unchecked）');
  });

  it('検証コマンドが未検査のまま codex を選ぶときは警告を付ける', () => {
    expect(formatLine({ decision: 'codex', exclusion: null, verifyStatus: 'unchecked' }, inputs())).toBe(
      '実行手段: codex — 除外なし（files=3 lines=120 severity=low verify=unchecked）※検証コマンドは未検査。委譲前に実行できることを確かめる',
    );
  });
});

describe('CLI', () => {
  const script = path.join(__dirname, 'delegation-triage.cjs');

  it('--json で 1 行 JSON を出し、成功時は終了コード 0 にする', () => {
    const result = spawnSync(
      process.execPath,
      [script, '--paths', 'a.ts', '--files', '3', '--lines', '120', '--verify', 'custom verify', '--json'],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout.trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toEqual({
      decision: 'codex',
      exclusion: null,
      verifyChecked: false,
      inputs: {
        paths: ['a.ts'],
        files: 3,
        lines: 120,
        severity: 'low',
        verify: 'custom verify',
        manualVerify: null,
        docOnly: null,
        interactiveDesign: null,
      },
      line: '実行手段: codex — 除外なし（files=3 lines=120 severity=low verify=unchecked）※検証コマンドは未検査。委譲前に実行できることを確かめる',
    });
  });

  it('引数不備は終了コード 2 と理由・使い方を stderr に出す', () => {
    const result = spawnSync(process.execPath, [script, '--paths', 'a.ts', '--files', '1'], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('--lines は必須です');
    expect(result.stderr).toContain('使い方:');
  });

  it('評価時の検証未指定も終了コード 2 にする', () => {
    const result = spawnSync(process.execPath, [script, '--paths', 'a.ts', '--files', '1', '--lines', '1'], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('--verify は必須です。自動検証が無いタスクは --manual-verify "<理由>"、文書だけのタスクは --doc-only "<理由>" を指定してください');
  });

  it('理由を JSON に保持する', () => {
    const result = spawnSync(process.execPath, [
      script, '--paths', 'a.md', '--files', '1', '--lines', '1',
      '--manual-verify', '目視', '--doc-only', '規約', '--json',
    ], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      decision: 'main', exclusion: 'E6', inputs: { manualVerify: '目視', docOnly: '規約' },
    });
  });
});
