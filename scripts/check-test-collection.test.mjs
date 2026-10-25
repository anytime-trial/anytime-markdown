import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ALLOWLIST,
  CI_RUN_ALLOWLIST,
  collectTestFiles,
  findJestPackages,
  findPackageDirs,
  isAllowlisted,
  packageOfTestPath,
  parseCoverageRemainingPackages,
  parseListTestsOutput,
  parseWorkflowTestPackages,
  selectPackagesNotRunInCi,
  selectUncollected,
} from './check-test-collection.mjs';

test('coverage-remaining の ALL は行継続を展開してパッケージ名を返す', () => {
  const action = 'run: |\n  ALL="alpha beta \\\n       gamma"\n  for p in $ALL; do\n    echo "$p"\n  done\n';
  assert.deepEqual(parseCoverageRemainingPackages(action), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(parseCoverageRemainingPackages('ALL=""'), []);
  assert.throws(() => parseCoverageRemainingPackages('run: echo no packages'), /ALL/);
});

test('CI は同じステップの run と working-directory がテスト起動するときだけ数える', () => {
  const workflow = [
    'steps:',
    '  - name: Build alpha',
    '    run: npm run build',
    '    working-directory: packages/alpha',
    '  - name: Test beta',
    '    run: npx jest --coverage',
    '    working-directory: packages/beta',
    '  - name: Package gamma',
    '    run: npm run package',
    '    working-directory: packages/gamma',
    '  - name: Test delta',
    '    working-directory: packages/delta',
    '    run: |',
    '      npm run build',
    '      npm run test -- --runInBand',
    '  - name: Test epsilon',
    '    run: npm test',
    '    working-directory: packages/epsilon',
    '  - name: Root test',
    '    run: npm test',
    '  - name: Build zeta',
    '    run: echo done',
    '    working-directory: packages/zeta',
    '  - name: Remaining tests',
    '    uses: ./.github/actions/coverage-remaining',
  ].join('\n');
  assert.deepEqual(parseWorkflowTestPackages(workflow), {
    packages: ['beta', 'delta', 'epsilon'],
    usesCoverageRemaining: true,
  });
  assert.deepEqual(parseWorkflowTestPackages('  - name: Other\n    run: npm run build'), {
    packages: [],
    usesCoverageRemaining: false,
  });
});

test('テストパスのパッケージを取り出し、CI 未実行分だけ昇順で返す', () => {
  assert.equal(packageOfTestPath('packages/alpha/src/a.test.ts'), 'alpha');
  assert.equal(packageOfTestPath('scripts/a.test.mjs'), undefined);
  assert.deepEqual(
    selectPackagesNotRunInCi(['zeta', 'alpha', 'beta', 'alpha'], ['beta'], [
      { name: 'zeta', reason: '別の CI ジョブで実行' },
    ]),
    ['alpha'],
  );
});

test('CI_RUN_ALLOWLIST の各エントリは理由を持つ', () => {
  for (const entry of CI_RUN_ALLOWLIST) {
    assert.ok(entry.name.length > 0, 'name が空');
    assert.ok(entry.reason && entry.reason.length > 0, `理由がない: ${entry.name}`);
  }
});

test('収集済みのテストは漏れとして挙げない', () => {
  const actual = ['packages/a/src/__tests__/x.test.ts'];
  assert.deepEqual(selectUncollected(actual, actual, []), []);
});

test('存在するのに収集されていないテストを挙げる', () => {
  const actual = [
    'packages/a/src/__tests__/x.test.ts',
    'packages/a/src/__tests__/y.test.tsx',
  ];
  const listed = ['packages/a/src/__tests__/x.test.ts'];
  assert.deepEqual(selectUncollected(actual, listed, []), ['packages/a/src/__tests__/y.test.tsx']);
});

test('allowlist の前方一致は漏れから除く', () => {
  const actual = ['packages/web-app/e2e/toolbar.spec.ts'];
  assert.deepEqual(selectUncollected(actual, [], ALLOWLIST), []);
  assert.equal(isAllowlisted('packages/web-app/e2e/toolbar.spec.ts', ALLOWLIST), true);
  assert.equal(isAllowlisted('packages/web-app/src/__tests__/a.test.ts', ALLOWLIST), false);
});

test('allowlist の各エントリは理由を持つ（理由なしの除外を許さない）', () => {
  for (const entry of ALLOWLIST) {
    assert.ok(entry.prefix.length > 0, 'prefix が空');
    assert.ok(entry.reason && entry.reason.length > 0, `理由がない: ${entry.prefix}`);
  }
});

test('結果は昇順で安定する（差分ノイズを出さない）', () => {
  const actual = ['packages/b/z.test.ts', 'packages/a/a.test.ts'];
  assert.deepEqual(selectUncollected(actual, [], []), [
    'packages/a/a.test.ts',
    'packages/b/z.test.ts',
  ]);
});

test('--listTests の出力から絶対パス行だけを拾い repo 相対へ直す', () => {
  const stdout = [
    'ts-jest[config] (WARN) ...',
    '/repo/packages/a/src/__tests__/x.test.ts',
    '  /repo/packages/a/src/__tests__/y.test.tsx  ',
    '',
  ].join('\n');
  assert.deepEqual(parseListTestsOutput(stdout, '/repo'), [
    'packages/a/src/__tests__/x.test.ts',
    'packages/a/src/__tests__/y.test.tsx',
  ]);
});

test('走査は node_modules / dist を除外し .tsx も拾う', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-test-collection-'));
  try {
    mkdirSync(join(root, 'packages/a/src/__tests__'), { recursive: true });
    mkdirSync(join(root, 'packages/a/node_modules/dep/__tests__'), { recursive: true });
    mkdirSync(join(root, 'packages/a/dist/__tests__'), { recursive: true });
    writeFileSync(join(root, 'packages/a/src/__tests__/x.test.ts'), '');
    writeFileSync(join(root, 'packages/a/src/__tests__/y.test.tsx'), '');
    writeFileSync(join(root, 'packages/a/src/__tests__/z.ts'), '');
    writeFileSync(join(root, 'packages/a/node_modules/dep/__tests__/dep.test.ts'), '');
    writeFileSync(join(root, 'packages/a/dist/__tests__/built.test.js'), '');

    const found = collectTestFiles(join(root, 'packages/a'), root).sort();
    assert.deepEqual(found, [
      'packages/a/src/__tests__/x.test.ts',
      'packages/a/src/__tests__/y.test.tsx',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('走査の母集合は jest 設定の有無で絞らない（設定ごと無いパッケージこそ収集漏れ）', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-test-collection-all-'));
  try {
    mkdirSync(join(root, 'packages/withConfig'), { recursive: true });
    mkdirSync(join(root, 'packages/noConfig/src/__tests__'), { recursive: true });
    writeFileSync(join(root, 'packages/withConfig/jest.config.js'), 'module.exports = {};');
    writeFileSync(join(root, 'packages/noConfig/src/__tests__/orphan.test.ts'), '');

    const dirs = findPackageDirs(root).map((d) => d.replace(root + '/', ''));
    assert.deepEqual(dirs, ['packages/noConfig', 'packages/withConfig']);

    // 母集合から集めれば、設定を持たないパッケージのテストも漏れとして挙がる。
    const actual = dirs.flatMap((d) => collectTestFiles(join(root, d), root));
    assert.deepEqual(selectUncollected(actual, [], []), ['packages/noConfig/src/__tests__/orphan.test.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('jest 設定を持つパッケージだけを --listTests の対象にする', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-test-collection-pkg-'));
  try {
    mkdirSync(join(root, 'packages/withConfig'), { recursive: true });
    mkdirSync(join(root, 'packages/without'), { recursive: true });
    writeFileSync(join(root, 'packages/withConfig/jest.config.js'), 'module.exports = {};');

    const found = findJestPackages(root).map((p) => p.configPath.replace(root + '/', ''));
    assert.deepEqual(found, ['packages/withConfig/jest.config.js']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('本番の ALLOWLIST が「収集される側」を誤って隠していない', () => {
  // allowlist は別ランナー担当分だけを覆う。src 配下の通常テストを覆っていたら、
  // 本物の収集漏れが永久に見えなくなる。
  for (const entry of ALLOWLIST) {
    assert.ok(
      !entry.prefix.includes('/src/__tests__'),
      `通常のユニットテスト置き場を除外している: ${entry.prefix}`,
    );
  }
});
