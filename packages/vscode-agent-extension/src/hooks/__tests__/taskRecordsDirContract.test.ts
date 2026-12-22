// log.md の置き場所の決め方は、次の 3 か所がコードを共有せずに同じ規則を持つ。食い違うと、
// エージェントが書いた log.md を Trail が取り込まない。
//   - Trail の取り込み（trail-caravan-book の resolveJudgmentLogTasksDir）
//   - 判断ログのフック（claudeHookSetup が生成する agent-status-report.mjs）
//   - 記憶層のフック（agent-core の findTaskRecordsDir）
// Trail だけは lep.json の docsRoot も見る。daemon の設定で、フックからは場所が分からないため比べない。
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { resolveJudgmentLogTasksDir } from '../../../../trail-caravan-book/src/ingest/judgment-log/resolveTasksDir';
import { findTaskRecordsDir } from '../../../../agent-core/src/memory/memoryPaths';

jest.mock('node:os', () => {
  const actual: typeof import('node:os') = jest.requireActual('node:os');
  return {
    ...actual,
    homedir: () => {
      const home = process.env.HOME;
      if (!home) throw new Error('HOME 未設定: 本番ホームへの書き込みを禁止');
      return home;
    },
  };
});

interface Case {
  readonly name: string;
  /** 一時フォルダ（git ルート）の CLAUDE.md。null なら置かない */
  readonly claudeMd: ((root: string) => string) | null;
  /** 選ばれるべき場所（git ルートからの相対） */
  readonly expected: string;
  readonly env?: boolean;
  readonly cwd?: string;
  /** Trail に渡すルート。省略時は git ルート */
  readonly trailRoot?: string;
  readonly submodule?: boolean;
}

const ENV_DIR = 'env-tasks';
const CHOSEN = 'chosen/records/tasks';
const LOCAL = 'docs/records/tasks';
const relative = (): string => '# x\n\n- docsRoot: ./chosen\n';

const cases: Case[] = [
  { name: '環境変数', claudeMd: relative, env: true, expected: ENV_DIR },
  { name: 'docsRoot が絶対パス', claudeMd: (root) => `- docsRoot: ${root}/chosen\n`, expected: CHOSEN },
  { name: 'docsRoot が相対パス', claudeMd: relative, expected: CHOSEN },
  { name: 'docsRoot の後ろに空白', claudeMd: () => '- docsRoot: chosen  \n', expected: CHOSEN },
  { name: 'docsRoot 行が無い', claudeMd: () => '# x\n', expected: LOCAL },
  { name: 'CLAUDE.md が無い', claudeMd: null, expected: LOCAL },
  { name: 'サブフォルダに別の CLAUDE.md と docs がある', claudeMd: relative, cwd: 'sub', expected: CHOSEN },
  { name: 'submodule（.git がファイルで commondir が無い）', claudeMd: relative, submodule: true, expected: CHOSEN },
  { name: 'worktree で docsRoot が相対パス', claudeMd: relative, cwd: 'wt', expected: CHOSEN },
  { name: 'worktree で docsRoot 行が無い', claudeMd: () => '# x\n', cwd: 'wt', expected: LOCAL },
  { name: 'Trail も worktree をルートとして受け取る', claudeMd: relative, cwd: 'wt', trailRoot: 'wt', expected: CHOSEN },
];

describe('判断ログの場所の契約', () => {
  let home: string;
  let root: string;
  let originalHome: string | undefined;
  let originalEnv: string | undefined;

  beforeEach(() => {
    originalHome = process.env.HOME;
    originalEnv = process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    delete process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-contract-home-'));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-contract-root-'));
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    process.env.HOME = home;
    if (!home.startsWith(os.tmpdir())) throw new Error('本番ホームへの書き込みを禁止');
    jest.resetModules();
  });

  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    if (originalEnv === undefined) delete process.env.MEMORY_CORE_JUDGMENT_LOG_DIR;
    else process.env.MEMORY_CORE_JUDGMENT_LOG_DIR = originalEnv;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  function hookDir(cwd: string, envValue?: string): string {
    const { setupClaudeHooks } = require('../claudeHookSetup') as typeof import('../claudeHookSetup');
    expect(setupClaudeHooks(root)).toBe(true);
    const childEnv: NodeJS.ProcessEnv = { ...process.env, HOME: home, ANYTIME_AIRSPACE: 'off' };
    delete childEnv.MEMORY_CORE_JUDGMENT_LOG_DIR;
    if (envValue !== undefined) childEnv.MEMORY_CORE_JUDGMENT_LOG_DIR = envValue;
    const stdout = execFileSync(process.execPath, [path.join(home, '.claude', 'scripts', 'agent-status-report.mjs'), 'session-start'], {
      cwd, encoding: 'utf8', input: JSON.stringify({ cwd, session_id: 'contract-session' }),
      env: childEnv, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const context = (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    const line = context.split('\n').find((value) => value.startsWith('場所: '));
    expect(line).toBeDefined();
    return line!.slice('場所: '.length, -'/<TASK-ID>/log.md'.length);
  }

  test.each(cases)('$name', ({ claudeMd, expected, env, cwd = '.', trailRoot = '.', submodule }) => {
    if (submodule) {
      fs.mkdirSync(path.join(root, 'modules'));
      fs.writeFileSync(path.join(root, '.git'), 'gitdir: modules\n');
    } else {
      // git worktree add が作る形: worktree 側の .git ファイル → 本体の .git/worktrees/<名前>/commondir
      const gitdir = path.join(root, '.git', 'worktrees', 'wt');
      fs.mkdirSync(gitdir, { recursive: true });
      fs.writeFileSync(path.join(gitdir, 'commondir'), '../..\n');
      fs.mkdirSync(path.join(root, 'wt'));
      fs.writeFileSync(path.join(root, 'wt', '.git'), `gitdir: ${gitdir}\n`);
    }
    // 選ばれるべきでない候補も実在させ、取り違えたら落ちるようにする。
    for (const dir of [ENV_DIR, CHOSEN, LOCAL, `sub/${LOCAL}`, `wt/${LOCAL}`, `wt/${CHOSEN}`]) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    fs.writeFileSync(path.join(root, 'sub', 'CLAUDE.md'), '- docsRoot: docs\n');
    if (claudeMd !== null) {
      for (const dir of ['.', 'wt']) fs.writeFileSync(path.join(root, dir, 'CLAUDE.md'), claudeMd(root));
    }

    const start = path.join(root, cwd);
    const envDir = env ? path.join(root, ENV_DIR) : undefined;
    const envObject = { MEMORY_CORE_JUDGMENT_LOG_DIR: envDir };
    expect({
      trail: resolveJudgmentLogTasksDir({ gitRoot: path.join(root, trailRoot), env: envObject }),
      judgmentHook: hookDir(start, envDir),
      memoryHook: findTaskRecordsDir(start, undefined, envObject),
    }).toEqual({
      trail: path.join(root, expected),
      judgmentHook: path.join(root, expected),
      memoryHook: path.join(root, expected),
    });
  });

  test.each(['env', 'docsRoot'] as const)('%s の指す場所が無いとき、どれも別の候補へ落とさない', (kind) => {
    fs.mkdirSync(path.join(root, '.git'));
    fs.mkdirSync(path.join(root, 'docs', 'records', 'tasks'), { recursive: true });
    const missing = path.join(root, 'missing');
    const env = kind === 'env' ? { MEMORY_CORE_JUDGMENT_LOG_DIR: missing } : {};
    if (kind === 'docsRoot') fs.writeFileSync(path.join(root, 'CLAUDE.md'), '- docsRoot: missing\n');
    expect(resolveJudgmentLogTasksDir({ gitRoot: root, env })).toBe(kind === 'env' ? missing : path.join(missing, 'records', 'tasks'));
    expect(hookDir(root, kind === 'env' ? missing : undefined)).toBe('<docsRoot>/records/tasks');
    expect(findTaskRecordsDir(root, undefined, env)).toBeNull();
  });
});
