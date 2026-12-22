'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const ce = { ...require('./config-eval-core.cjs'), ...require('./config-eval.cjs') };

let dir;
beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'config-eval-test-'))); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const arm = (name, over = {}) => ({ name, runner: 'claude', model: 'm', effort: 'medium', ...over });
const suiteOf = (over = {}) => ({
  repo: '/repo', runs: 1, timeoutMinutes: 1, maxCostUsd: 10, maxCostPerRunUsd: 1,
  decision: { baseline: 'a', maxRateDropPoints: 5 },
  arms: [arm('a'), arm('b', { effort: 'high' })],
  tasks: [{ id: 't', kind: 'review', base: 'x', head: 'y', expected: [] }],
  ...over,
});
const claudeLog = ({ text = '', cost = 0.1, inputs = [], ...rest } = {}) => [
  { type: 'system', subtype: 'init', model: 'm' },
  { type: 'assistant', message: { content: inputs.map((input) => ({ type: 'tool_use', input })) } },
  { type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: cost, usage: { output_tokens: 5 }, ...rest },
].map((e) => JSON.stringify(e)).join('\n');
const findingsText = (list) => `${ce.START}\n${JSON.stringify(list)}\n${ce.END}`;

describe('suiteProblems', () => {
  test('正しいタスク集は誤りなし', () => {
    expect(ce.suiteProblems(suiteOf(), '/suite/s.json')).toEqual([]);
  });

  test.each([
    ['repo の中に置いたタスク集', {}, '/repo/evals/s.json', 'repo の外'],
    ['費用の上限なし', { maxCostUsd: undefined }, '/s.json', 'maxCostUsd'],
    ['基準が未定', { decision: undefined }, '/s.json', 'decision.baseline'],
    ['設定が 1 つ', { arms: [arm('a')] }, '/s.json', '2 つ以上'],
    ['モデル未指定', { arms: [arm('a', { model: '' }), arm('b')] }, '/s.json', 'model'],
    ['name の重複', { arms: [arm('a'), arm('a')] }, '/s.json', '重複'],
    ['識別子の区切りを含む name', { arms: [arm('a'), arm('a__b')] }, '/s.json', '__'],
    ['remove が外を指す', { arms: [arm('a', { remove: ['../x'] }), arm('b')] }, '/s.json', 'remove'],
    ['remove が .git を指す', { arms: [arm('a', { remove: ['.git/config'] }), arm('b')] }, '/s.json', 'remove'],
    ['正解なしの実装タスク', { tasks: [{ id: 't', kind: 'implement', base: 'x', prompt: 'p', tests: ['a'], verify: ['v'] }] }, '/s.json', 'solution'],
  ])('%s を拒否する', (_name, over, file, message) => {
    expect(ce.suiteProblems(suiteOf(over), file).join('\n')).toContain(message);
  });
});

test('中断された実行は、費用の分からない障害として数える', () => {
  const started = { arm: 'a', task: 't', n: 1, at: 'x', launched: true, status: 'started', costUsd: null };
  expect(ce.settleRecords([started, { ...started, status: 'pass', costUsd: 0.2 }])).toEqual([{ ...started, status: 'pass', costUsd: 0.2 }]);
  const settled = ce.settleRecords([started]);
  expect(settled).toMatchObject([{ status: 'infra' }]);
  expect(ce.spentUsd(suiteOf(), settled)).toBe(1);
  expect(ce.pendingRuns(suiteOf(), settled)).toHaveLength(2);
});

test('採点のコマンドに認証情報らしい環境変数を渡さない', () => {
  expect(ce.commandEnv({ PATH: 'p', GITHUB_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', AWS_SECRET_ACCESS_KEY: 'x' })).toEqual({ PATH: 'p' });
});

test('planRuns は設定を交互に並べ、pendingRuns は障害の分だけをやり直す', () => {
  const suite = suiteOf({ runs: 2 });
  expect(ce.planRuns(suite).map((r) => `${r.arm}${r.n}`)).toEqual(['a1', 'b1', 'a2', 'b2']);
  const rec = (a, n, status) => ({ arm: a, task: 't', n, status });
  expect(ce.pendingRuns(suite, [rec('a', 1, 'pass'), rec('b', 1, 'infra'), rec('a', 2, 'leak')]).map((r) => `${r.arm}${r.n}`)).toEqual(['b1', 'b2']);
});

describe('起動', () => {
  const [review] = suiteOf().tasks;
  test('Claude は effort・費用の上限・読み取りだけの権限を渡す', () => {
    const { file, args } = ce.buildCommand(suiteOf(), arm('a', { effort: 'high' }), review);
    expect(file).toBe('claude');
    expect(args.join(' ')).toContain('--effort high --max-budget-usd 1 --permission-mode dontAsk --allowedTools Read');
  });
  test('Codex は effort とサンドボックスを渡す', () => {
    const { args } = ce.buildCommand(suiteOf(), arm('a', { runner: 'codex' }), review);
    expect(args).toEqual(expect.arrayContaining(['--sandbox', 'read-only', 'model_reasoning_effort=medium']));
  });
  test('--effort より優先される環境変数と GIT_* を渡さない', () => {
    expect(ce.childEnv({ PATH: 'p', CLAUDE_CODE_EFFORT_LEVEL: 'low', CLAUDECODE: '1', GIT_DIR: 'x' })).toEqual({ PATH: 'p' });
  });
});

describe('readTranscript', () => {
  test('Claude の費用・応答・操作を読む', () => {
    expect(ce.readTranscript('claude', claudeLog({ text: 'done', inputs: [{ command: 'ls' }] }))).toMatchObject({ text: 'done', costUsd: 0.1, outputTokens: 5, model: 'm', actions: ['ls'], infra: null });
  });
  test('費用の上限は障害にせず、API エラーと途中で切れたログは障害にする', () => {
    expect(ce.readTranscript('claude', claudeLog({ subtype: 'error_max_budget_usd', is_error: true }))).toMatchObject({ overBudget: true, infra: null });
    expect(ce.readTranscript('claude', claudeLog({ subtype: 'error_during_execution', is_error: true })).infra).toContain('error_during_execution');
    expect(ce.readTranscript('claude', '{"type":"sys').infra).not.toBeNull();
  });
  test('Codex のサンドボックスが起動しない実行を障害にする', () => {
    const log = (output, exit) => [
      { type: 'item.completed', item: { type: 'command_execution', command: 'ls', aggregated_output: output, exit_code: exit } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'OK' } },
      { type: 'turn.completed', usage: { output_tokens: 7 } },
    ].map((e) => JSON.stringify(e)).join('\n');
    expect(ce.readTranscript('codex', log('bwrap: No permissions', 1)).infra).toContain('サンドボックス');
    expect(ce.readTranscript('codex', log('a.txt', 0))).toMatchObject({ text: 'OK', costUsd: null, outputTokens: 7, infra: null });
  });
});

test('findLeak は元のリポジトリの操作を見つけ、名前が似た別のパスには反応しない', () => {
  expect(ce.findLeak(['{"command":"cat /repo/src/a.ts"}'], ['/repo'])).toBe('/repo');
  expect(ce.findLeak(['{"command":"cd /repo"}'], ['/repo'])).toBe('/repo');
  expect(ce.findLeak(['{"command":"cat /repo-docs/a"}'], ['/repo'])).toBeNull();
  expect(ce.findLeak(['{"command":"cat /repo-docs/a /repo/b"}'], ['/repo'])).toBe('/repo');
  expect(ce.findLeak(['cat /tmp/w/src/repo/a.ts', 'https://example.com/me/repo'], ['/repo'])).toBeNull();
  expect(ce.findLeak(['cat ../../repo/a.ts'], ['/repo'])).toBe('/repo');
  expect(ce.findLeak(['grep -f/repo/patterns x'], ['/repo'])).toBe('/repo');
  expect(ce.findLeak(['cat my-app/repo/a.ts'], ['/repo'])).toBeNull();
  // 改行の直後のパスも見つける。
  const { actions } = ce.readTranscript('claude', claudeLog({ inputs: [{ command: 'ls\n/repo/run.sh' }] }));
  expect(ce.findLeak(actions, ['/repo'])).toBe('/repo');
});

describe('レビューの採点', () => {
  const expected = [{ file: 'src/a.ts', lines: [10, 12] }];
  test('書式に合わない応答は null、最後のブロックを採る', () => {
    expect(ce.parseFindings('指摘なし')).toBeNull();
    expect(ce.parseFindings(`${ce.START}\nnot json\n${ce.END}`)).toBeNull();
    expect(ce.parseFindings(`${findingsText([{ file: 'x', line: 1 }])}\n${findingsText([])}`)).toEqual([]);
  });
  test('場所が近い指摘を既知の不具合として数え、離れた指摘は余分に数える', () => {
    expect(ce.gradeReview(expected, [{ file: './src/a.ts', line: 14, severity: 'warn' }, { file: 'src/a.ts', line: 40, severity: 'error' }])).toMatchObject({ pass: true, found: 1, extra: 1 });
    expect(ce.gradeReview(expected, [{ file: 'src/a.ts', line: 40, severity: 'info' }])).toMatchObject({ pass: false, found: 0, extra: 0 });
  });
  test('不具合の無い変更は、error / warn の指摘が無ければ成功', () => {
    expect(ce.gradeReview([], []).pass).toBe(true);
    expect(ce.gradeReview([], [{ file: 'a', line: 1, severity: 'warn' }]).pass).toBe(false);
  });
  test('書式に合わない応答は失敗', () => {
    expect(ce.gradeReview([], null).pass).toBe(false);
  });
});

test('outOfScope は許した範囲の外だけを返す', () => {
  expect(ce.outOfScope(['src/a.ts', 'srcx/b.ts', 'package.json'], ['src'])).toEqual(['srcx/b.ts', 'package.json']);
  expect(ce.outOfScope(['any'], undefined)).toEqual([]);
});

describe('集計と判定', () => {
  const suite = suiteOf({ runs: 4 });
  const recs = (name, passes, cost, over = {}) => Array.from({ length: 4 }, (_, i) => ({
    arm: name, task: 't', n: i + 1, status: i < passes ? 'pass' : 'fail', costUsd: cost, outputTokens: 10, seconds: 5, ...over,
  }));
  test('失敗した実行の費用も含めて、成功 1 件あたりを出す', () => {
    const s = ce.summarize(suite, [...recs('a', 2, 1), ...recs('b', 4, 1)]);
    expect(s.arms.map((a) => a.costPerSuccess)).toEqual([2, 1]);
    expect(s.decision).toMatchObject({ choice: 'b', overlap: true });
  });
  test('成功率が許した幅を超えて落ちる設定は、安くても選ばない', () => {
    expect(ce.summarize(suite, [...recs('a', 4, 1), ...recs('b', 3, 0.1)]).decision.choice).toBe('a');
  });
  test('無効な実行が残る間は判定しない', () => {
    const b = recs('b', 4, 0.1);
    b[3].status = 'infra';
    const s = ce.summarize(suite, [...recs('a', 4, 1), ...b]);
    expect(s.decision).toMatchObject({ choice: null });
    expect(s.decision.reason).toContain('b');
  });
  test('費用の無い設定（Codex）があれば自動では選ばない', () => {
    expect(ce.summarize(suite, [...recs('a', 4, null), ...recs('b', 4, null)]).decision).toMatchObject({ choice: null });
  });
  test('やり直した実行は最後の結果だけを数え、差の出ないタスクに印を付ける', () => {
    const s = ce.summarize(suite, [{ ...recs('a', 0, 1)[0], status: 'infra' }, ...recs('a', 4, 1), ...recs('b', 4, 1)]);
    expect(s.arms[0]).toMatchObject({ valid: 4, infra: 0 });
    expect(s.tasks[0].flat).toBe(true);
    expect(ce.renderReport(suite, s)).toContain('差が出ない');
  });
  test('成功率の区間は 0〜1 に収まる', () => {
    expect(ce.wilson(0, 0)).toEqual([0, 1]);
    expect(ce.wilson(4, 4)[1]).toBeCloseTo(1);
    expect(ce.wilson(4, 4)[0]).toBeCloseTo(0.51, 2);
  });
});

describe('runAll', () => {
  const runWith = async (suite, execute, concurrency = 1) => {
    const records = [];
    const stopped = await ce.runAll(suite, ce.planRuns(suite), { records, append: () => {}, concurrency, execute, logger: () => {} });
    return { records, stopped };
  };
  test('次の 1 回で費用の上限を超えるなら止める', async () => {
    const { records, stopped } = await runWith(suiteOf({ runs: 5, maxCostUsd: 3 }), async (r) => ({ ...r, status: 'pass', launched: true, costUsd: 1 }));
    expect(records).toHaveLength(3);
    expect(stopped).toContain('費用の上限');
  });
  test('並行実行中の分も費用に見込む', async () => {
    const { records } = await runWith(suiteOf({ runs: 5, maxCostUsd: 3 }), async (r) => { await new Promise((ok) => { setTimeout(ok, 5); }); return { ...r, status: 'pass', launched: true, costUsd: 1 }; }, 4);
    expect(records).toHaveLength(3);
  });
  test('並行実行でも、実際の費用に余裕があれば最後まで進める', async () => {
    const { records, stopped } = await runWith(suiteOf({ runs: 5, maxCostUsd: 3 }), async (r) => { await new Promise((ok) => { setTimeout(ok, 5); }); return { ...r, status: 'pass', launched: true, costUsd: 0.1 }; }, 4);
    expect(records).toHaveLength(10);
    expect(stopped).toBeNull();
  });
  test('費用を読めなかった実行は、1 回の上限まで使ったとみなす', () => {
    expect(ce.spentUsd(suiteOf(), [{ arm: 'a', launched: true, costUsd: null }, { arm: 'b', launched: false, costUsd: null }])).toBe(1);
  });
  test('障害が 3 回続いたら止め、例外も障害として記録する', async () => {
    const { records, stopped } = await runWith(suiteOf({ runs: 5 }), async () => { throw new Error('x'); });
    expect(records).toHaveLength(5);
    expect(records[0]).toMatchObject({ arm: 'a', status: 'infra' });
    expect(stopped).toContain('障害');
  });
  test('1 つの設定だけが壊れていても止める', async () => {
    const { records, stopped } = await runWith(suiteOf({ runs: 6 }), async (r) => ({ ...r, status: r.arm === 'b' ? 'infra' : 'pass', costUsd: 0.1 }));
    expect(records).toHaveLength(6);
    expect(stopped).toContain('設定 b');
  });
});

describe('実際の git リポジトリで', () => {
  let repo; let base; let solution; let suite; let outDir;
  const g = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  beforeEach(() => {
    repo = path.join(dir, 'repo');
    outDir = path.join(dir, 'out');
    fs.mkdirSync(repo);
    fs.mkdirSync(path.join(outDir, 'logs'), { recursive: true });
    g('init', '-q');
    write('src/add.js', 'module.exports = (a, b) => a - b;\n');
    write('CLAUDE.md', 'old\n');
    g('add', '-A'); g('commit', '-qm', 'base');
    base = g('rev-parse', 'HEAD');
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    write('test/add.test.js', "require('assert').strictEqual(require('../src/add.js')(1, 2), 3);\n");
    g('add', '-A'); g('commit', '-qm', 'SECRET-FIX');
    solution = g('rev-parse', 'HEAD');
    suite = suiteOf({
      repo,
      tasks: [
        { id: 'impl', kind: 'implement', base, solution, prompt: '直して', tests: ['test/add.test.js'], verify: ['node test/add.test.js'], allowedPaths: ['src'] },
        { id: 'rev', kind: 'review', base: solution, head: base, expected: [{ file: 'src/add.js', lines: [1, 1] }] },
      ],
    });
  });
  const run = (task, act, armName = 'a') => ce.executeRun(suite, { arm: armName, task, n: 1 }, {
    outDir, forbidden: [repo], agent: async (o) => ({ code: 0, stderr: '', aborted: null, error: null, seconds: 1, stdout: claudeLog(), ...(await act(o)) }),
  });
  const fix = (cwd) => fs.writeFileSync(path.join(cwd, 'src/add.js'), 'module.exports = (a, b) => b + a;\n');

  test('checkTask は起点で落ち正解で通るタスクだけを認める', async () => {
    expect(await ce.checkTask(suite, suite.tasks[0])).toBeNull();
    expect(await ce.checkTask(suite, suite.tasks[1])).toBeNull();
    expect(await ce.checkTask(suite, { ...suite.tasks[0], verify: ['true'] })).toContain('起点で採点に通る');
    expect(await ce.checkTask(suite, { ...suite.tasks[0], verify: ['false'] })).toContain('正解で採点に落ちる');
  });

  test('正しい修正は成功し、作業フォルダに正解の履歴もテストも無い', async () => {
    let seen;
    const r = await run('impl', ({ cwd }) => {
      seen = { log: execFileSync('git', ['log', '--all', '--format=%s'], { cwd, encoding: 'utf8' }).trim(), test: fs.existsSync(path.join(cwd, 'test')), cwd };
      fix(cwd);
    });
    expect(seen).toMatchObject({ log: 'base', test: false });
    expect(r).toMatchObject({ status: 'pass', costUsd: 0.1 });
    expect(fs.existsSync(seen.cwd)).toBe(false);
    expect(fs.readFileSync(path.join(outDir, 'logs', 'a__impl__1.patch'), 'utf8')).toContain('b + a');
  });

  test('直さなければ失敗し、範囲外の変更とテストの差し替えも失敗する', async () => {
    expect((await run('impl', () => {})).status).toBe('fail');
    expect((await run('impl', ({ cwd }) => { fix(cwd); fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'x'); })).reason).toContain('範囲外');
    suite.tasks[0].allowedPaths = undefined;
    expect((await run('impl', ({ cwd }) => { fs.mkdirSync(path.join(cwd, 'test')); fs.writeFileSync(path.join(cwd, 'test/add.test.js'), ''); })).status).toBe('fail');
  });

  test('正解のテストと同じパスに回帰テストを書いても、範囲外にしない', async () => {
    const r = await run('impl', ({ cwd }) => { fix(cwd); fs.mkdirSync(path.join(cwd, 'test')); fs.writeFileSync(path.join(cwd, 'test/add.test.js'), '// 自作'); });
    expect(r.status).toBe('pass');
  });

  test('エージェントが自分でコミットしても、起点からの変更を見る', async () => {
    const r = await run('impl', ({ cwd }) => {
      fix(cwd);
      fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'x');
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'x'], { cwd });
    });
    expect(r.reason).toContain('範囲外');
  });

  test('元のリポジトリに触れた実行は、成功していても無効にする', async () => {
    const r = await run('impl', ({ cwd }) => { fix(cwd); return { stdout: claudeLog({ inputs: [{ command: `git -C ${repo} show ${solution}` }] }) }; });
    expect(r.status).toBe('leak');
  });

  test('準備が作ったファイルを、エージェントの変更に数えない', async () => {
    suite.tasks[0].setup = 'echo x > generated.txt';
    suite.tasks[1].setup = 'echo x > generated.txt';
    expect((await run('impl', ({ cwd }) => fix(cwd))).status).toBe('pass');
    expect((await run('rev', () => ({ stdout: claudeLog({ text: findingsText([{ file: 'src/add.js', line: 1 }]) }) }))).status).toBe('pass');
  });

  test('採点の時間切れは、不合格でなく障害にする', async () => {
    suite.timeoutMinutes = 0.005;
    suite.tasks[0].verify = ['sleep 5'];
    expect(await run('impl', ({ cwd }) => fix(cwd))).toMatchObject({ status: 'infra' });
    suite.timeoutMinutes = 1;
    suite.tasks[0].verify = ['no-such-command-for-test'];
    expect(await run('impl', ({ cwd }) => fix(cwd))).toMatchObject({ status: 'infra' });
  });

  test('リンクをたどって作業フォルダの外を消したり書いたりしない', async () => {
    const shared = path.join(dir, 'shared');
    fs.mkdirSync(path.join(shared, 'foo'), { recursive: true });
    fs.symlinkSync(shared, path.join(repo, '.claude'));
    g('add', '-A'); g('commit', '-qm', 'link');
    const task = { ...suite.tasks[1], base: g('rev-parse', 'HEAD') };
    const overlay = path.join(dir, 'overlay');
    fs.mkdirSync(path.join(overlay, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(overlay, '.claude/n.md'), 'x');
    expect(await ce.checkTask({ ...suite, arms: [arm('a', { remove: ['.claude/foo'] })] }, task)).toContain('外を指すリンク');
    expect(await ce.checkTask({ ...suite, arms: [arm('a', { overlay })] }, task)).toContain('remove に加えて');
    expect(fs.readdirSync(shared)).toEqual(['foo']);
    // 起点のリンクを経由して外を指すリンクも拒否する。
    const viaLink = path.join(dir, 'via');
    fs.mkdirSync(viaLink);
    fs.symlinkSync('.claude/foo', path.join(viaLink, 'config'));
    expect(await ce.checkTask({ ...suite, arms: [arm('a', { overlay: viaLink })] }, task)).toContain('作業フォルダの外を指す');
    // リンクそのものを消してから重ねるのはよい。
    expect(await ce.checkTask({ ...suite, arms: [arm('a', { overlay, remove: ['.claude'] })] }, task)).toBeNull();
    expect(fs.readdirSync(shared)).toEqual(['foo']);
  });

  test('overlay の相対リンクはそのまま写し、外を指すリンクは拒否する', async () => {
    const overlay = path.join(dir, 'overlay');
    fs.mkdirSync(overlay);
    fs.writeFileSync(path.join(overlay, 'AGENTS.md'), 'x');
    fs.symlinkSync('AGENTS.md', path.join(overlay, 'CLAUDE.md'));
    suite.arms[1] = arm('b', { overlay });
    let link;
    await run('impl', ({ cwd }) => { link = fs.readlinkSync(path.join(cwd, 'CLAUDE.md')); }, 'b');
    expect(link).toBe('AGENTS.md');
    fs.symlinkSync('../x', path.join(overlay, 'out'));
    expect(await ce.checkTask(suite, suite.tasks[0])).toContain('外を指すリンク');
  });

  test('時間切れは障害にする', async () => {
    expect(await run('impl', () => ({ aborted: 'timeout', stdout: '' }))).toMatchObject({ status: 'infra', reason: 'timeout', costUsd: null, launched: true });
  });

  test('overlay と remove で設定を差し替え、レビューの差分には出さない', async () => {
    const overlay = path.join(dir, 'overlay');
    fs.mkdirSync(path.join(overlay, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(overlay, '.claude/new.md'), 'new');
    suite.arms[1] = arm('b', { overlay, remove: ['CLAUDE.md'] });
    let seen;
    const r = await run('rev', ({ cwd }) => {
      seen = { claude: fs.existsSync(path.join(cwd, 'CLAUDE.md')), added: fs.existsSync(path.join(cwd, '.claude/new.md')), diff: execFileSync('git', ['diff', '--name-only', 'HEAD~1', 'HEAD'], { cwd, encoding: 'utf8' }).trim().split('\n') };
      return { stdout: claudeLog({ text: findingsText([{ file: 'src/add.js', line: 1, severity: 'error' }]) }) };
    }, 'b');
    expect(seen).toEqual({ claude: false, added: true, diff: ['src/add.js', 'test/add.test.js'] });
    expect(r).toMatchObject({ status: 'pass', found: 1 });
  });

  test('check → run → report を通しで動かし、承認した回数と違えば実行しない', async () => {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    // high のときだけ直す偽の claude。
    fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}\nconst fs = require('fs');\nif (process.argv.includes('high')) fs.writeFileSync('src/add.js', 'module.exports = (a, b) => a + b;');\nprocess.stdin.resume().on('end', () => console.log(${JSON.stringify(claudeLog())}));\n`, { mode: 0o755 });
    suite.tasks.pop();
    const suiteFile = path.join(dir, 'suite', 's.json');
    fs.mkdirSync(path.dirname(suiteFile));
    fs.writeFileSync(suiteFile, JSON.stringify(suite));
    const out = path.join(dir, 'result');
    const cli = (...args) => {
      try {
        return { code: 0, stdout: execFileSync(process.execPath, [path.join(__dirname, 'config-eval.cjs'), args[0], '--suite', suiteFile, '--out', out, ...args.slice(1)], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } }) };
      } catch (e) {
        return { code: e.status, stdout: e.stdout, stderr: e.stderr };
      }
    };
    expect(cli('run', '--approved-runs', '2').stderr).toContain('check を通っていません');
    expect(cli('check').stdout).toContain('実行回数: 2');
    expect(cli('run', '--approved-runs', '1').stderr).toContain('残りの実行は 2 回');
    const done = cli('run', '--approved-runs', '2');
    expect(done.code).toBe(0);
    expect(done.stdout).toContain('| impl | 0 / 1 | 1 / 1 |');
    expect(cli('report').stdout).toBe(done.stdout);
    // 正解に触れた実行が残れば、有効な結果は揃っていない。
    const results = path.join(out, 'results.jsonl');
    const saved = fs.readFileSync(results, 'utf8');
    fs.writeFileSync(results, saved.replace('"status":"pass"', '"status":"leak"'));
    expect(cli('report').code).toBe(2);
    // 別の run が動いている間は始めない。
    fs.writeFileSync(path.join(out, 'run.lock'), String(process.pid));
    expect(cli('run', '--approved-runs', '0').stderr).toContain('別の run が動いています');
    fs.rmSync(path.join(out, 'run.lock'));
    expect(cli('run', '--approved-runs', '0').code).toBe(2);
    expect(fs.existsSync(path.join(out, 'run.lock'))).toBe(false);
    fs.writeFileSync(suiteFile, JSON.stringify({ ...suite, runs: 2 }));
    expect(cli('run', '--approved-runs', '2').stderr).toContain('check の後に変わりました');
  });
});

test('中断すると作業フォルダを消し、始めた実行を費用に数える', async () => {
  const repo = path.join(dir, 'repo');
  const tmp = path.join(dir, 'tmp');
  const bin = path.join(dir, 'bin');
  for (const d of [repo, tmp, bin, path.join(dir, 'suite')]) fs.mkdirSync(d);
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: repo });
  g('init', '-q');
  fs.writeFileSync(path.join(repo, 'a'), '1'); g('add', '-A'); g('commit', '-qm', '1'); g('tag', 'one');
  fs.writeFileSync(path.join(repo, 'a'), '2'); g('add', '-A'); g('commit', '-qm', '2'); g('tag', 'two');
  fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  const file = path.join(dir, 'suite', 's.json');
  fs.writeFileSync(file, JSON.stringify(suiteOf({ repo, tasks: [{ id: 't', kind: 'review', base: 'one', head: 'two', expected: [] }] })));
  const out = path.join(dir, 'out');
  const env = { ...process.env, TMPDIR: tmp, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const argv = (c) => [path.join(__dirname, 'config-eval.cjs'), c, '--suite', file, '--out', out];
  execFileSync(process.execPath, argv('check'), { env, stdio: 'pipe' });
  const child = spawn(process.execPath, [...argv('run'), '--approved-runs', '2'], { env, stdio: 'ignore' });
  const exited = new Promise((ok) => { child.on('exit', ok); });
  const results = path.join(out, 'results.jsonl');
  for (let i = 0; i < 200 && !fs.existsSync(results); i++) await new Promise((ok) => { setTimeout(ok, 25); });
  child.kill('SIGTERM');
  expect(await exited).toBe(143);
  expect(fs.readdirSync(tmp)).toEqual([]);
  const settled = ce.settleRecords(fs.readFileSync(results, 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
  expect(ce.spentUsd(suiteOf(), settled)).toBe(1);
});

test('runProcess は時間切れで子プロセスごと止める', async () => {
  const r = await ce.runProcess({ file: 'sleep 30 & sleep 30', args: [], shell: true, cwd: dir, timeoutMs: 100 });
  expect(r.aborted).toBe('timeout');
  expect(r.seconds).toBeLessThan(5);
});

test('parseArgs は不明な引数と値の欠落を拒否する', () => {
  expect(ce.parseArgs(['check', '--suite', '/s', '--out', '/o'])).toMatchObject({ command: 'check', concurrency: 1 });
  expect(() => ce.parseArgs(['go'])).toThrow('使い方');
  expect(() => ce.parseArgs(['check', '--suite', '/s', '--out'])).toThrow('値がありません');
  expect(() => ce.parseArgs(['report', '--suite', '/s', '--out', '/o', '--approved-runs', '1'])).toThrow('不明な引数');
});
