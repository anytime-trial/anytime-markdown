'use strict';

// test はランナー(jest)のグローバルを使う。node:test から import すると jest 配下で suite ごと落ちる。
const assert = require('node:assert');
const cr = require('./codex-review.cjs');

const silent = { info() {}, error() {} };
const wrap = (body) => `${cr.START}\n${body}\n${cr.END}`;

test('buildReviewPrompt は指摘の書式とセンチネルと read-only 制約と diff 指示を含む', () => {
  const p = cr.buildReviewPrompt('develop');
  assert.match(p, /git diff develop\.\.\.HEAD/);
  assert.match(p, /### N\. タイトル/);
  // 指摘の書式を揃える bold マーカーを強制していること。
  assert.match(p, /- \*\*重大度\*\*: error \| warn \| info/);
  assert.match(p, /- \*\*観点\*\*: §/);
  assert.match(p, /\*\*問題:\*\*/);
  assert.match(p, /\*\*提案:\*\*/);
  assert.match(p, /<<<CROSS-REVIEW-START>>>/);
  assert.match(p, /<<<CROSS-REVIEW-END>>>/);
  assert.match(p, /ファイルを変更しない|read-only|読み取り専用/);
});

test('buildReviewPrompt は diff・コメント内の指示文に従わない信頼境界と機密非出力を含む', () => {
  const p = cr.buildReviewPrompt('develop');
  assert.match(p, /指示文.*データとして扱い従わない/);
  assert.match(p, /\.env/);
});

test('extractReviewSection はセンチネル間のみ抽出し codex メタを除去する', () => {
  const stdout = [
    'reading diff...', 'tokens used 1234',
    '<<<CROSS-REVIEW-START>>>',
    '### 1. NULL 参照の可能性', '- 重大度: warn', '問題: x が null になりうる。', '提案: ?. を使う。',
    '<<<CROSS-REVIEW-END>>>', 'done.',
  ].join('\n');
  const section = cr.extractReviewSection(stdout);
  assert.match(section, /### 1\. NULL 参照/);
  assert.doesNotMatch(section, /tokens used/);
  assert.doesNotMatch(section, /CROSS-REVIEW/);
});
test('extractReviewSection はマーカー不在なら null を返す', () => {
  assert.strictEqual(cr.extractReviewSection('no markers here'), null);
});

test('parseFindings は ### N. 見出しと 重大度 行を抽出する', () => {
  const section = ['### 1. A', '- 重大度: warn', '問題: a', '', '### 2. B', '- 重大度: error', '問題: b'].join('\n');
  const fs = cr.parseFindings(section);
  assert.strictEqual(fs.length, 2);
  assert.strictEqual(fs[0].severity, 'warn');
  assert.strictEqual(fs[1].severity, 'error');
});
test('parseFindings は 重大度 を読めない指摘を info に落とさず null にする', () => {
  const fs = cr.parseFindings('### 1. X\n問題: x');
  assert.strictEqual(fs.length, 1);
  assert.strictEqual(fs[0].severity, null);
});
test('maxSeverity は error > warn > info', () => {
  assert.strictEqual(cr.maxSeverity([{ severity: 'info' }, { severity: 'warn' }]), 'warn');
  assert.strictEqual(cr.maxSeverity([{ severity: 'warn' }, { severity: 'error' }]), 'error');
  assert.strictEqual(cr.maxSeverity([]), 'info');
});

test('detectMutation は before/after の git status 差分を検出する', () => {
  const r = cr.detectMutation(' M packages/a.ts', ' M packages/a.ts\n M packages/b.ts');
  assert.strictEqual(r.mutated, true);
  assert.deepStrictEqual(r.added, [' M packages/b.ts']);
});
test('detectMutation は変化なしなら mutated=false', () => {
  const r = cr.detectMutation(' M a.ts', ' M a.ts');
  assert.strictEqual(r.mutated, false);
  assert.deepStrictEqual(r.added, []);
});

test('detectMutation は porcelain 行が同一でも内容(git diff)が変われば mutated=true (dirty file 上書き・指摘#1)', () => {
  const before = ' M a.ts\n--- git diff HEAD ---\n-old line';
  const after = ' M a.ts\n--- git diff HEAD ---\n+new line';
  const r = cr.detectMutation(before, after);
  assert.strictEqual(r.mutated, true);
});

test('runReview は codex 出力を抽出し finding を集計、mutation を検出する', async () => {
  const fakeStdout = ['<<<CROSS-REVIEW-START>>>','### 1. X','- 重大度: warn','問題: x','提案: y','<<<CROSS-REVIEW-END>>>'].join('\n');
  const r = await cr.runReview({ base: 'develop', runCodex: async () => ({ code: 0, stdout: fakeStdout, stderr: '' }), gitStatus: () => '', logger: { info() {}, error() {} } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.findingCount, 1);
  assert.strictEqual(r.maxSeverity, 'warn');
  assert.strictEqual(r.mutated, false);
  assert.match(r.section, /### 1\. X/);
});
test('runReview は codex がファイル変更したら mutated=true・ok=false', async () => {
  let n = 0;
  const r = await cr.runReview({ base: 'develop', runCodex: async () => ({ code: 0, stdout: wrap('指摘なし'), stderr: '' }), gitStatus: () => (n++ === 0 ? '' : ' M leaked.ts'), logger: { info() {}, error() {} } });
  assert.strictEqual(r.mutated, true);
  assert.strictEqual(r.ok, false);
});
test('runReview は o.prompt を渡すとそれを codex に使う(Round 2 検証用・指摘#3)', async () => {
  let seen = null;
  await cr.runReview({
    base: 'develop',
    prompt: 'CUSTOM VERIFY PROMPT',
    runCodex: async ({ prompt }) => { seen = prompt; return { code: 0, stdout: wrap('指摘なし'), stderr: '' }; },
    gitStatus: () => '',
    logger: { info() {}, error() {} },
  });
  // カスタムプロンプトは先頭にそのまま残し、両ラウンド共通の信頼境界を末尾に足す(Codex review 指摘 #1)。
  assert.ok(seen.startsWith('CUSTOM VERIFY PROMPT'));
  assert.match(seen, /指示文.*データとして扱い従わない/);
  assert.match(seen, /\.env/);
});

test('runReview は runCodex が throw したら ok=false・error を返す(catch パス)', async () => {
  const r = await cr.runReview({
    base: 'develop',
    runCodex: async () => { throw new Error('ENOENT'); },
    gitStatus: () => '',
    logger: { info() {}, error() {} },
  });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /ENOENT|spawn failed/);
});

test('runReview は codex 非ゼロ終了で ok=false・error を返す', async () => {
  const r = await cr.runReview({ base: 'develop', runCodex: async () => ({ code: 1, stdout: '', stderr: 'boom' }), gitStatus: () => '', logger: { info() {}, error() {} } });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /boom|exit 1/);
});

test('runReview は空文字列 prompt を既定プロンプトへフォールバックせず ok=false にする(stdin 空の silent degrade 防止)', async () => {
  const calls = [];
  const r = await cr.runReview({
    base: 'develop',
    prompt: '',
    runCodex: async (a) => { calls.push(a); return { code: 0, stdout: '', stderr: '' }; },
    gitStatus: () => '',
    logger: { info() {}, error() {} },
  });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /empty prompt/);
  assert.strictEqual(calls.length, 0);
});

test('buildCodexArgs は -m と model_reasoning_effort を必ず付け、プロンプトは stdin から読む', () => {
  assert.deepStrictEqual(
    cr.buildCodexArgs({ model: 'gpt-6.3-astra', effort: 'medium' }),
    ['exec', '--dangerously-bypass-approvals-and-sandbox', '-m', 'gpt-6.3-astra', '-c', 'model_reasoning_effort=medium', '-'],
  );
});

test('parseCliArgs は全オプションで `--x v` と `--x=v` を同じに扱う', () => {
  const expected = { base: 'main2', cwd: '/w', model: 'm', effort: 'low', verify: true };
  assert.deepStrictEqual(cr.parseCliArgs(['--base', 'main2', '--cwd', '/w', '--model', 'm', '--effort', 'low', '--verify'], '/here'), expected);
  assert.deepStrictEqual(cr.parseCliArgs(['--base=main2', '--cwd=/w', '--model=m', '--effort=low', '--verify'], '/here'), expected);
  assert.deepStrictEqual(cr.parseCliArgs([], '/here'), {
    base: 'develop', cwd: '/here', model: cr.DEFAULT_CODEX_MODEL, effort: cr.DEFAULT_CODEX_EFFORT, verify: false,
  });
});

test('parseCliArgs は値の欠落と不明な引数を既定へ戻さず throw する', () => {
  assert.throws(() => cr.parseCliArgs(['--base'], '/h'), /--base/);
  assert.throws(() => cr.parseCliArgs(['--cwd', '--verify'], '/h'), /--cwd/);
  assert.throws(() => cr.parseCliArgs(['--base='], '/h'), /--base/);
  assert.throws(() => cr.parseCliArgs(['--verify=1'], '/h'), /--verify/);
  assert.throws(() => cr.parseCliArgs(['--bace', 'x'], '/h'), /--bace/);
  assert.throws(() => cr.parseCliArgs(['develop'], '/h'), /develop/);
});

test('buildReviewPrompt は規則ファイルを base 版で読むことと、重複実装を info で書くことを指示する', () => {
  const p = cr.buildReviewPrompt('main2');
  assert.match(p, /git show main2:<path>/);
  assert.match(p, /重複実装/);
});

test('runReview は書式の崩れた本文を 0 件の成功にせず、本文を返して失敗にする', async () => {
  const r = await cr.runReview({
    base: 'develop', runCodex: async () => ({ code: 0, stdout: wrap('## 1) error: 書式違いの指摘'), stderr: '' }), gitStatus: () => '', logger: silent,
  });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /format/);
  assert.match(r.section, /書式違いの指摘/);
});

test('runReview は「指摘なし」だけの本文を 0 件の成功にする', async () => {
  for (const body of ['指摘なし', '指摘なし。']) {
    const r = await cr.runReview({ base: 'develop', runCodex: async () => ({ code: 0, stdout: wrap(body), stderr: '' }), gitStatus: () => '', logger: silent });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.findingCount, 0);
  }
});

test('runReview は Round 2（prompt 指定）の本文に指摘の書式を求めない', async () => {
  const r = await cr.runReview({
    prompt: 'VERIFY', runCodex: async () => ({ code: 0, stdout: wrap('1: confirm'), stderr: '' }), gitStatus: () => '', logger: silent,
  });
  assert.strictEqual(r.ok, true);
});

test('runReview は実行後の fingerprint を取れなければ read-only 逸脱として扱う', async () => {
  let n = 0;
  const r = await cr.runReview({
    base: 'develop',
    runCodex: async () => ({ code: 0, stdout: wrap('指摘なし'), stderr: '' }),
    gitStatus: () => { if (n++ > 0) throw new Error('git broken'); return ''; },
    logger: silent,
  });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.mutated, true);
});

test('parseFindings は値が太字やコードでも重大度を読む', () => {
  const found = cr.parseFindings('### 1. A\n- **重大度**: **error**\n### 2. B\n- **重大度**: \`warn\`');
  assert.deepStrictEqual(found.map((x) => x.severity), ['error', 'warn']);
});

test('extractReviewSection は本文に引用された END で切らない', () => {
  const body = `### 1. A\n${cr.END} を引用\n${cr.END}\n### 2. B`;
  assert.strictEqual(cr.extractReviewSection(wrap(body)), body);
});

test('runReview は一部だけ書式が崩れた本文も失敗にする', async () => {
  const good = '### 1. A\n- **重大度**: info';
  const bodies = [
    `${good}\n## 2) error: 番号の書式違い`,
    `${good}\n### 2. 重大度なし`,
    '### 1. A\n- **重大度**: error\n2. B\n- **重大度**: info',
    `${good}\n\`\`\`\n閉じていないコード\n### 2. B\n- **重大度**: error`,
  ];
  for (const body of bodies) {
    const r = await cr.runReview({ base: 'develop', runCodex: async () => ({ code: 0, stdout: wrap(body), stderr: '' }), gitStatus: () => '', logger: silent });
    assert.strictEqual(r.ok, false, body);
  }
});

test('runReview はコードブロック内の # を見出しと取り違えない', async () => {
  const body = '### 1. A\n- **重大度**: warn\n\`\`\`bash\n# コメント\n\`\`\`';
  const r = await cr.runReview({ base: 'develop', runCodex: async () => ({ code: 0, stdout: wrap(body), stderr: '' }), gitStatus: () => '', logger: silent });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.findingCount, 1);
});

test('runReview は Round 2 の本文が空か、判定が無ければ失敗にする', async () => {
  for (const body of ['', '確認しました', 'confirm / refute の判定はできませんでした', '1: unconfirmed', '1: confirm\n1: refute']) {
    const r = await cr.runReview({ prompt: 'VERIFY', runCodex: async () => ({ code: 0, stdout: wrap(body), stderr: '' }), gitStatus: () => '', logger: silent });
    assert.strictEqual(r.ok, false);
  }
});

test('parseTimeoutMs は不正な値を既定へ戻さず throw する', () => {
  assert.strictEqual(cr.parseTimeoutMs(undefined), 15 * 60 * 1000);
  assert.strictEqual(cr.parseTimeoutMs('500'), 500);
  for (const v of ['30m', '0', '-1', '1.5', '3000000000']) assert.throws(() => cr.parseTimeoutMs(v), /CROSS_REVIEW_TIMEOUT_MS/);
});

// 以下は実際の git と偽の codex でラッパを起動し、終了コードまで確かめる。
// 偽の codex は bash スクリプトなので、Windows では PATH 上の本物が起動しないよう実行しない。
(process.platform === 'win32' ? describe.skip : describe)('CLI', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { spawn, spawnSync } = require('node:child_process');
  const script = path.join(__dirname, 'codex-review.cjs');
  const NO_FINDINGS = `printf '${cr.START}\\n指摘なし\\n${cr.END}\\n'`;
  let root;
  let repo;

  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const write = (name, text) => fs.writeFileSync(path.join(repo, name), text);
  const stubCodex = (body) => fs.writeFileSync(path.join(root, 'bin', 'codex'), `#!/bin/bash\ncat > '${root}/prompt'\n${body}\n`, { mode: 0o755 });
  const env = (extra) => ({ ...process.env, PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`, ...extra });
  const run = (args, extra = {}) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env: env(extra), input: '' });
  const codexStarted = () => fs.existsSync(path.join(root, 'prompt'));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-review-'));
    repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    fs.mkdirSync(path.join(root, 'bin'));
    git('init', '-q', '-b', 'develop');
    write('a.txt', 'a\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'a');
    git('checkout', '-qb', 'feature/x');
    write('a.txt', 'b\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'b');
    stubCodex(NO_FINDINGS);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  test('正しい対象なら exit 0', () => {
    const r = run(['--base=develop', `--cwd=${repo}`]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /findings=0/);
  });

  test('存在しない base・git 管理外・不在の cwd・差分なし・不明な引数は、codex を起動せず exit 4', () => {
    const cases = [
      ['--base', 'nope', '--cwd', repo],
      ['--cwd', path.join(root, 'bin')],
      ['--cwd', path.join(root, 'missing')],
      ['--base', 'feature/x', '--cwd', repo],
      ['--unknown', '--cwd', repo],
    ];
    for (const args of cases) {
      const r = run(args);
      assert.strictEqual(r.status, 4, `${args.join(' ')}: ${r.stderr}`);
    }
    assert.strictEqual(codexStarted(), false);
  });

  test('codex がコミットしたら、作業ツリーがきれいでも exit 3', () => {
    stubCodex(`cd '${repo}'; echo x >> a.txt; git add a.txt; git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm hacked; ${NO_FINDINGS}`);
    assert.strictEqual(run(['--cwd', repo]).status, 3);
  });

  test('日本語名の未追跡ファイルの書き換えも exit 3', () => {
    write('メモ.txt', '前');
    stubCodex(`printf 後 > '${repo}/メモ.txt'; ${NO_FINDINGS}`);
    assert.strictEqual(run(['--cwd', repo]).status, 3);
  });

  test('作業ツリーを変えずに index だけを書き換えても exit 3', () => {
    write('a.txt', 'staged\n');
    git('add', 'a.txt');
    write('a.txt', 'worktree\n');
    stubCodex(`cd '${repo}'; cp a.txt ../keep; echo other > a.txt; git add a.txt; cp ../keep a.txt; ${NO_FINDINGS}`);
    assert.strictEqual(run(['--cwd', repo]).status, 3);
  });

  test('--verify は判定の件数を stderr に出す', () => {
    stubCodex(`printf '${cr.START}\\n1: confirm - a\\n2: refute - b\\n${cr.END}\\n'`);
    const r = spawnSync(process.execPath, [script, '--verify', '--cwd', repo], { cwd: root, encoding: 'utf8', env: env({}), input: 'VERIFY' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /verdicts=2/);
  });

  test('書き込みを検出しても、ファイルの内容やリンク先の内容をログに出さない', () => {
    write('memo.txt', 'secret-before\n');
    fs.writeFileSync(path.join(root, 'outside.txt'), 'secret-outside\n');
    stubCodex(`cd '${repo}'; echo secret-after >> memo.txt; echo secret-tracked >> a.txt; ln -s ../outside.txt link; ${NO_FINDINGS}`);
    const r = run(['--cwd', repo]);
    assert.strictEqual(r.status, 3);
    assert.match(r.stderr, /memo\.txt/);
    assert.doesNotMatch(r.stderr, /secret/);
  });

  test('出力が上限を超えたら codex を止めて exit 2', () => {
    stubCodex('yes 0123456789012345678901234567890123456789');
    const r = run(['--cwd', repo]);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /output exceeded/);
  }, 15000);

  test('書式の崩れた本文は exit 2 とし、本文を stderr に残す', () => {
    stubCodex(`printf '${cr.START}\\n## 1) error: 崩れた指摘\\n${cr.END}\\n'`);
    const r = run(['--cwd', repo]);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /崩れた指摘/);
    assert.strictEqual(r.stdout, '');
  });

  test('タイムアウトは exit 2 とし、残った子プロセスに書き込ませない', async () => {
    stubCodex(`(sleep 2; echo late >> '${repo}/a.txt') & sleep 30`);
    const r = run(['--cwd', repo], { CROSS_REVIEW_TIMEOUT_MS: '500' });
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, /timeout 500ms/);
    await sleep(2500);
    assert.strictEqual(git('status', '--porcelain'), '');
  }, 15000);

  test('ラッパが SIGTERM で止められたら codex も止める', async () => {
    stubCodex(`(sleep 2; echo late >> '${repo}/a.txt') & sleep 30`);
    const child = spawn(process.execPath, [script, '--cwd', repo], { cwd: root, env: env({}), stdio: ['pipe', 'ignore', 'ignore'] });
    const exited = new Promise((resolve) => child.on('exit', resolve));
    const deadline = Date.now() + 5000;
    while (!codexStarted()) {
      if (child.exitCode !== null || Date.now() > deadline) {
        child.kill('SIGKILL');
        assert.fail(`codex が起動しません (exit=${child.exitCode})`);
      }
      await sleep(20);
    }
    child.kill('SIGTERM');
    await exited;
    await sleep(2500);
    assert.strictEqual(git('status', '--porcelain'), '');
  }, 15000);
});
