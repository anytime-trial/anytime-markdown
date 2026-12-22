import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import {
  AirspaceClaim,
  classifyGitCommand,
  evaluateBashGate,
  evaluateEditGate,
  evaluateSessionStartGate,
  evaluateWriteConflict,
  findClaudePid,
  isAirspaceDisabledByCommand,
  isClaimLive,
  listLiveClaims,
  parseBashWriteTargets,
  parseWorktreeRemoveTarget,
  readProcessStartTime,
  resolveAirspaceDir,
  writeClaim,
} from '../airspace';

function tempDir(): string {
  return mkdtempSync('/tmp/anytime-airspace-');
}

function claim(overrides: Partial<AirspaceClaim> = {}): AirspaceClaim {
  return {
    sessionId: 'session-a',
    pid: 999_999_999,
    starttime: '1',
    worktree: '/repo',
    branch: 'develop',
    file: '',
    updatedAt: '2026-07-13T05:32:11.123Z',
    ...overrides,
  };
}

// isClaimLive は /proc/<pid>/comm === 'claude' を要求するため、実行ファイル名は必ず 'claude' にする。
// 複数プロセスを立てる場合は subdir を分ける（同じディレクトリに 2 つ目の 'claude' は作れない）。
function startClaudeNamedProcess(dir: string, subdir = 'bin'): ChildProcessWithoutNullStreams {
  const binDir = join(dir, subdir);
  mkdirSync(binDir, { recursive: true });
  const executable = join(binDir, 'claude');
  symlinkSync('/bin/sleep', executable);
  return spawn(executable, ['30']);
}

/**
 * ゾンビ（`<defunct>`）状態の 'claude' 名プロセスを作る。
 *
 * 親シェルが背景ジョブを wait しないため、子は終了しても回収されず Z のまま残る。
 * Claude Code 自体も VS Code のターミナル配下で同じ状態になり得る（実機で 4 件観測）。
 * Node は自前の子を自動回収するので、間に sh を挟まないとゾンビは再現できない。
 */
async function startZombieClaudeProcess(
  dir: string,
  subdir: string,
): Promise<{ readonly parent: ChildProcessWithoutNullStreams; readonly pid: number }> {
  const binDir = join(dir, subdir);
  mkdirSync(binDir, { recursive: true });
  const executable = join(binDir, 'claude');
  symlinkSync('/bin/sleep', executable);

  // `exec` で親シェルを sleep に置き換えるのが要点。シェルのまま前景ジョブを待つと、
  // dash の wait() が背景の子まで回収してしまいゾンビが再現できない（実測）。
  // sleep は wait() を呼ばないため、子は回収されず Z のまま残る。
  const parent = spawn('sh', ['-c', `"${executable}" 0 & echo $!; exec sleep 30`]);
  const pid = await new Promise<number>((resolvePid, rejectPid) => {
    const timer = setTimeout(() => rejectPid(new Error('zombie pid was not reported')), 5_000);
    parent.stdout.once('data', (chunk: Buffer) => {
      clearTimeout(timer);
      resolvePid(Number.parseInt(chunk.toString('utf8').trim(), 10));
    });
  });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    if (stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] === 'Z') {
      return { parent, pid };
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`pid ${pid} did not become a zombie`);
}

describe('実機検証の回帰: 環境変数プレフィックスでゲートがすり抜けない', () => {
  const MY = '/repo';

  function other(): AirspaceClaim {
    return claim({ sessionId: 'other-1', worktree: MY, branch: 'feature/other' });
  }

  // 先頭トークンが git でないと none を返していたため、無害な環境変数の代入 1 つで
  // ゲートが丸ごと無効化されていた（実機で発覚）。
  it('環境変数の代入プレフィックスがあっても分類できる', () => {
    expect(classifyGitCommand('FOO=1 git reset --hard')).toBe('discard');
    expect(classifyGitCommand('TZ=UTC git clean -fd')).toBe('discard');
    expect(classifyGitCommand('A=1 B=2 git stash')).toBe('discard');
    expect(classifyGitCommand('FOO=1 git switch develop')).toBe('branch-change');
    expect(classifyGitCommand('FOO=1 git status')).toBe('none');
  });

  it('env コマンド経由でも分類できる', () => {
    expect(classifyGitCommand('env FOO=1 git reset --hard')).toBe('discard');
    expect(classifyGitCommand('env git clean -fd')).toBe('discard');
  });

  it('プレフィックス付きでも deny する', () => {
    expect(evaluateBashGate('FOO=1 git reset --hard', [other()], MY).kind).toBe('deny');
    expect(evaluateBashGate('TZ=UTC git clean -fd', [other()], MY).kind).toBe('deny');
  });

  it('worktree remove もプレフィックスを剥がして削除対象を解決する', () => {
    expect(parseWorktreeRemoveTarget('FOO=1 git worktree remove --force ../wt')).toBe('../wt');
  });

  // レビューで発覚: tokenize がクォート境界でトークンを割るため、KEY="value" が
  // ["KEY=", "value"] になり、代入の消費が途中で止まって素通りしていた。
  // 値のクォートはシェルで最も一般的な書き方であり、意図的な難読化ではない。
  it('値をクォートした代入でもすり抜けない', () => {
    expect(classifyGitCommand('TZ="UTC" git clean -fd')).toBe('discard');
    expect(classifyGitCommand("TZ='UTC' git clean -fd")).toBe('discard');
    expect(classifyGitCommand('A="1" B=\'2\' git reset --hard')).toBe('discard');
  });

  it('クォートした脱出口も正しく効く', () => {
    expect(isAirspaceDisabledByCommand('ANYTIME_AIRSPACE="off" git reset --hard')).toBe(true);
    expect(isAirspaceDisabledByCommand("ANYTIME_AIRSPACE='off' git reset --hard")).toBe(true);
    expect(isAirspaceDisabledByCommand('ANYTIME_AIRSPACE="on" git reset --hard')).toBe(false);
  });

  it('env のオプション付き・代入との混在でもすり抜けない', () => {
    expect(classifyGitCommand('env -i git reset --hard')).toBe('discard');
    expect(classifyGitCommand('env -u FOO git reset --hard')).toBe('discard');
    expect(classifyGitCommand('FOO=1 env BAR=2 git reset --hard')).toBe('discard');
  });

  // git -C <path> は「別の作業ツリー」を直接壊せる最も危険な形。グローバルオプションを
  // 読み飛ばさないとサブコマンドに到達できず、分類が none に落ちていた。
  it('git のグローバルオプションを読み飛ばして分類する', () => {
    expect(classifyGitCommand('git -C /other reset --hard')).toBe('discard');
    expect(classifyGitCommand('git -c user.name=x reset --hard')).toBe('discard');
    expect(classifyGitCommand('git --no-pager clean -fd')).toBe('discard');
    expect(classifyGitCommand('git -C /other status')).toBe('none');
  });

  // 再レビューで発覚: 実 git は worktree remove の相対パスを -C の指定先基点で解決するのに、
  // 実装は cwd 基点で解決していた。パスが食い違い、被害セッションと突合できず素通りする。
  it('git -C <dir> worktree remove --force <相対パス> は -C 基点で解決する', () => {
    const victim = claim({
      sessionId: 'victim-rel',
      worktree: '/repo/group/victim',
      branch: 'feature/rel',
    });
    // 自分は /repo/my-wt にいる。-C /repo/group/self から ../victim を消しに行く。
    // 実 git の削除対象は /repo/group/victim（cwd 基点なら /repo/victim になり取り違える）。
    const verdict = evaluateBashGate(
      'git -C /repo/group/self worktree remove --force ../victim',
      [victim],
      '/repo/my-wt',
      '/repo/my-wt',
    );
    expect(verdict.kind).toBe('deny');
  });

  it('git -C <path> は指定先の作業ツリーのセッションと突合する', () => {
    const victim = claim({ sessionId: 'victim-c', worktree: '/repo/other', branch: 'feature/c' });
    // 自分は /repo にいるが、-C で /repo/other を壊しに行く
    expect(evaluateBashGate('git -C /repo/other reset --hard', [victim], MY, MY).kind).toBe('deny');
    // 誰も居ない場所なら通す
    expect(evaluateBashGate('git -C /repo/empty reset --hard', [victim], MY, MY)).toEqual({
      kind: 'pass',
    });
  });

  // 脱出口は「フックの process.env」ではなくコマンド行から読む必要がある。
  // ユーザーが `ANYTIME_AIRSPACE=off <cmd>` と打っても、フックは別プロセスなので
  // その代入を環境変数としては受け取らない（deny の理由文が案内している手順が効かなくなる）。
  it('ANYTIME_AIRSPACE=off をコマンド行に付けると脱出できる', () => {
    expect(evaluateBashGate('ANYTIME_AIRSPACE=off git reset --hard', [other()], MY)).toEqual({
      kind: 'pass',
    });
    expect(evaluateBashGate('env ANYTIME_AIRSPACE=off git clean -fd', [other()], MY)).toEqual({
      kind: 'pass',
    });
    // off 以外の値では脱出しない
    expect(evaluateBashGate('ANYTIME_AIRSPACE=on git reset --hard', [other()], MY).kind).toBe(
      'deny',
    );
  });
});

describe('レビュー指摘の回帰: worktree remove は削除対象と突合する', () => {
  const MY = '/repo/main';
  const VICTIM = '/repo/.worktrees/feature';

  function victimClaim(): AirspaceClaim {
    return claim({ sessionId: 'victim-1', worktree: VICTIM, branch: 'feature/x' });
  }

  it('parseWorktreeRemoveTarget は --force 付きの削除対象パスだけを返す', () => {
    expect(parseWorktreeRemoveTarget('git worktree remove --force ../wt')).toBe('../wt');
    expect(parseWorktreeRemoveTarget('git worktree remove -f ../wt')).toBe('../wt');
    // --force が無ければ git 自身が dirty な worktree の削除を拒否するのでゲート不要
    expect(parseWorktreeRemoveTarget('git worktree remove ../wt')).toBeNull();
    expect(parseWorktreeRemoveTarget('git worktree list')).toBeNull();
  });

  it('他 worktree で作業中のセッションを remove --force しようとすると deny', () => {
    // 自分は /repo/main にいる。従来は「自分の worktree に生存クレームがあるか」しか見ておらず、
    // 削除対象（別 worktree）のクレームと突合していなかったため素通りしていた。
    const verdict = evaluateBashGate(
      `git worktree remove --force ${VICTIM}`,
      [victimClaim()],
      MY,
      MY,
    );
    expect(verdict.kind).toBe('deny');
  });

  it('誰もいない worktree の remove --force は通す', () => {
    const verdict = evaluateBashGate('git worktree remove --force /repo/.worktrees/empty', [victimClaim()], MY, MY);
    expect(verdict).toEqual({ kind: 'pass' });
  });

  it('相対パス指定でも cwd 基準で解決して突合する', () => {
    const verdict = evaluateBashGate(
      'git worktree remove --force ../.worktrees/feature',
      [victimClaim()],
      MY,
      '/repo/main',
    );
    expect(verdict.kind).toBe('deny');
  });
});

describe('findClaudePid / evaluateSessionStartGate / resolveAirspaceDir', () => {
  let dir = '';
  let child: ChildProcessWithoutNullStreams | null = null;

  afterEach(() => {
    if (child !== null && child.pid !== undefined) child.kill('SIGKILL');
    child = null;
    if (dir !== '' && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });

  it('findClaudePid は祖先を辿って claude プロセスを見つける', () => {
    // このテストプロセス（jest）の祖先に claude は居ない想定。存在しない pid からは null。
    expect(findClaudePid(999_999_999)).toBeNull();
  });

  it('findClaudePid は自分自身が claude なら自分を返す', () => {
    dir = tempDir();
    child = startClaudeNamedProcess(dir);
    const pid = child.pid ?? 0;
    expect(findClaudePid(pid)).toBe(pid);
  });

  it('evaluateSessionStartGate は同一 worktree の生存セッションを検出して advise', () => {
    const occupied = claim({ sessionId: 'other-1', worktree: '/repo', branch: 'feature/x' });
    expect(evaluateSessionStartGate([occupied], '/repo').kind).toBe('advise');
    // 別 worktree なら助言しない
    expect(evaluateSessionStartGate([occupied], '/other')).toEqual({ kind: 'pass' });
    // 単独なら助言しない
    expect(evaluateSessionStartGate([], '/repo')).toEqual({ kind: 'pass' });
  });

  it('resolveAirspaceDir は非 git ディレクトリで null を返す', () => {
    dir = tempDir();
    expect(resolveAirspaceDir(dir)).toBeNull();
  });
});

describe('同一プロセスの旧セッション（/clear 後）を他人と誤認しない', () => {
  let dir: string;
  let child: ChildProcessWithoutNullStreams | undefined;

  beforeEach(() => {
    dir = tempDir();
  });

  afterEach(() => {
    child?.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });

  it('writeClaim は同一 pid・別 sessionId のクレームを削除する', () => {
    child = startClaudeNamedProcess(dir);
    const pid = child.pid ?? 0;
    const starttime = readProcessStartTime(pid) ?? '';

    // /clear 前のセッション
    writeClaim(dir, claim({ sessionId: 'old-session', pid, starttime }));
    expect(existsSync(join(dir, 'claims', 'old-session.json'))).toBe(true);

    // /clear 後: 同じプロセスが新しい sessionId で走る
    writeClaim(dir, claim({ sessionId: 'new-session', pid, starttime }));

    expect(existsSync(join(dir, 'claims', 'old-session.json'))).toBe(false);
    expect(existsSync(join(dir, 'claims', 'new-session.json'))).toBe(true);
  });

  it('listLiveClaims は excludePid で自分自身のプロセスを除外する', () => {
    child = startClaudeNamedProcess(dir);
    const pid = child.pid ?? 0;
    const starttime = readProcessStartTime(pid) ?? '';

    writeClaim(dir, claim({ sessionId: 'stale-same-process', pid, starttime }));

    // sessionId だけで除外すると「生存している自分自身」を他人として拾ってしまう
    expect(listLiveClaims(dir, 'current-session')).toHaveLength(1);
    // pid でも除外すれば 0 件（＝単独作業ではゲートが発火しない）
    expect(listLiveClaims(dir, 'current-session', pid)).toHaveLength(0);
  });

  it('単独セッションでは破棄コマンドでもゲートが発火しない', () => {
    expect(evaluateBashGate('git reset --hard', [], '/repo')).toEqual({ kind: 'pass' });
  });
});

describe('classifyGitCommand — レビューで見つかった誤分類の回帰', () => {
  // `--` なしのパス指定は未コミット変更を破棄する。ブランチ指定と文字列では区別できないため、
  // 作業ツリー上に実在するかで判定する（実在判定が無ければブランチ扱い＝従来動作）。
  it('treats `git checkout <existing path>` as discard, not branch-change', () => {
    const ctx = { fileExists: (p: string) => p === 'src/a.ts' };
    expect(classifyGitCommand('git checkout src/a.ts', ctx)).toBe('discard');
    expect(classifyGitCommand('git checkout feature/x', ctx)).toBe('branch-change');
    // 実在判定を渡さなければブランチ扱い（過剰 deny を避ける）
    expect(classifyGitCommand('git checkout src/a.ts')).toBe('branch-change');
  });

  it('does not mistake a pathspec containing "f" for git clean --force', () => {
    expect(classifyGitCommand('git clean foo/')).toBe('none');
    expect(classifyGitCommand('git clean -f foo/')).toBe('discard');
  });

  it('classifies stash clear/drop as discard (退避済みの作業を消すため)', () => {
    expect(classifyGitCommand('git stash clear')).toBe('discard');
    expect(classifyGitCommand('git stash drop')).toBe('discard');
    expect(classifyGitCommand('git stash apply')).toBe('none');
    expect(classifyGitCommand('git stash pop')).toBe('none');
  });
});

describe('classifyGitCommand', () => {
  it('classifies discard commands', () => {
    expect(classifyGitCommand('git reset --hard HEAD~1')).toBe('discard');
    expect(classifyGitCommand('git clean -fd')).toBe('discard');
    expect(classifyGitCommand('git clean -n')).toBe('none');
    expect(classifyGitCommand('git stash')).toBe('discard');
    expect(classifyGitCommand('git stash list')).toBe('none');
    expect(classifyGitCommand('git stash pop')).toBe('none');
    expect(classifyGitCommand('git restore src/a.ts')).toBe('discard');
    expect(classifyGitCommand('git restore --staged src/a.ts')).toBe('none');
    expect(classifyGitCommand('git checkout -- src/a.ts')).toBe('discard');
    expect(classifyGitCommand('git branch -D feature/x')).toBe('discard');
    expect(classifyGitCommand('git worktree remove --force ../wt')).toBe('discard');
  });

  it('classifies branch changes and safe commands', () => {
    expect(classifyGitCommand('git switch develop')).toBe('branch-change');
    expect(classifyGitCommand('git checkout -b feat')).toBe('branch-change');
    expect(classifyGitCommand('git status')).toBe('none');
    expect(classifyGitCommand('npm test')).toBe('none');
    expect(classifyGitCommand('git log')).toBe('none');
  });
});

describe('process liveness', () => {
  it('treats a missing pid as dead', () => {
    expect(isClaimLive(claim())).toBe(false);
  });

  it('detects starttime mismatch for an existing pid', () => {
    const starttime = readProcessStartTime(process.pid);
    expect(starttime).not.toBeNull();
    expect(isClaimLive(claim({ pid: process.pid, starttime: `${starttime}-mismatch` }))).toBe(false);
  });

  // 実機回帰: ゾンビは /proc/<pid> が残り comm も 'claude' のまま starttime も一致するため、
  // 3 条件すべてを通過して「生存」と誤判定されていた。クレームが永久に GC されず、
  // 単独作業でも存在しないセッションとの衝突警告が出続けた（実機で 4 件滞留）。
  it('ゾンビプロセスのクレームを死亡として扱う', async () => {
    const dir = tempDir();
    try {
      const { parent, pid } = await startZombieClaudeProcess(dir, 'bin-zombie');
      try {
        const starttime = readProcessStartTime(pid);
        expect(starttime).not.toBeNull();
        if (starttime === null) throw new Error('zombie starttime is unavailable');

        // 誤判定の前提条件が実際に成立していることを固定する（ここが崩れるとテストが
        // 「ゾンビを検査していない」まま通ってしまう）。
        expect(existsSync(`/proc/${pid}`)).toBe(true);
        expect(readFileSync(`/proc/${pid}/comm`, 'utf8').trim()).toBe('claude');

        expect(isClaimLive(claim({ pid, starttime }))).toBe(false);
      } finally {
        parent.kill();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('listLiveClaims', () => {
  let dir = '';
  let child: ChildProcessWithoutNullStreams | null = null;
  let other: ChildProcessWithoutNullStreams | null = null;

  afterEach(() => {
    if (child !== null && child.pid !== undefined) child.kill();
    if (other !== null && other.pid !== undefined) other.kill();
    child = null;
    other = null;
    if (dir !== '' && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });

  it('removes dead and broken claims while returning other valid claims except self', () => {
    dir = tempDir();
    child = startClaudeNamedProcess(dir);
    const childPid = child.pid;
    expect(childPid).not.toBeUndefined();
    if (childPid === undefined) throw new Error('child pid is unavailable');
    const childStart = readProcessStartTime(childPid);
    expect(childStart).not.toBeNull();
    if (childStart === null) throw new Error('child starttime is unavailable');

    const claimsDir = join(dir, 'claims');
    const deadPath = join(claimsDir, 'dead.json');
    const brokenPath = join(claimsDir, 'broken.json');
    const selfPath = join(claimsDir, 'self.json');
    const otherPath = join(claimsDir, 'other.json');

    // 他セッションは別プロセスでなければならない。1 プロセスが 2 つの生存セッションを
    // 同時に持つことはなく（/clear は sessionId だけを変える）、同一 pid の旧クレームは
    // writeClaim が supersede して削除する。
    other = startClaudeNamedProcess(dir, 'bin-other');
    const otherPid = other.pid;
    if (otherPid === undefined) throw new Error('other pid is unavailable');
    const otherStart = readProcessStartTime(otherPid);
    if (otherStart === null) throw new Error('other starttime is unavailable');

    writeClaim(dir, claim({ sessionId: 'dead', pid: 999_999_999 }));
    writeFileSync(brokenPath, '{broken json');
    writeClaim(dir, claim({ sessionId: 'self', pid: childPid, starttime: childStart }));
    writeClaim(dir, claim({ sessionId: 'other', pid: otherPid, starttime: otherStart }));

    const live = listLiveClaims(dir, 'self');

    expect(live.map((item) => item.sessionId)).toEqual(['other']);
    expect(existsSync(deadPath)).toBe(false);
    expect(existsSync(brokenPath)).toBe(false);
    expect(existsSync(selfPath)).toBe(true);
    expect(existsSync(otherPath)).toBe(true);
  });

  // GC は isClaimLive に依存しているため、ゾンビを生存扱いするとクレームファイルが
  // 消えず、実機で観測された「1 worktree に 7 件の占有中」が積み上がる。
  it('ゾンビのクレームファイルを削除する', async () => {
    dir = tempDir();
    const { parent, pid } = await startZombieClaudeProcess(dir, 'bin-zombie');
    try {
      const starttime = readProcessStartTime(pid);
      if (starttime === null) throw new Error('zombie starttime is unavailable');
      writeClaim(dir, claim({ sessionId: 'zombie', pid, starttime }));
      const zombiePath = join(dir, 'claims', 'zombie.json');
      expect(existsSync(zombiePath)).toBe(true);

      expect(listLiveClaims(dir, 'self')).toEqual([]);
      expect(existsSync(zombiePath)).toBe(false);
    } finally {
      parent.kill();
    }
  });
});

describe('gate evaluation', () => {
  const other = claim({ sessionId: 'abcdef123456', worktree: '/repo', branch: 'feature/x' });

  it('does not fire for a single session or a different worktree', () => {
    expect(evaluateBashGate('git reset --hard', [], '/repo')).toEqual({ kind: 'pass' });
    expect(evaluateBashGate('git reset --hard', [claim({ worktree: '/other' })], '/repo')).toEqual({
      kind: 'pass',
    });
  });

  it('denies discard commands in the same worktree', () => {
    const verdict = evaluateBashGate('git reset --hard', [other], '/repo');
    expect(verdict.kind).toBe('deny');
    expect('reason' in verdict ? verdict.reason : '').toContain('abcdef12');
    expect('reason' in verdict ? verdict.reason : '').toContain('feature/x');
  });

  it('warns on branch changes in the same worktree', () => {
    expect(evaluateBashGate('git switch develop', [other], '/repo').kind).toBe('warn');
  });

  it('warns only when editing the same file', () => {
    expect(evaluateEditGate('/repo/src/a.ts', [claim({ file: '/repo/src/a.ts' })]).kind).toBe('warn');
    expect(evaluateEditGate('/repo/src/b.ts', [claim({ file: '/repo/src/a.ts' })])).toEqual({
      kind: 'pass',
    });
  });
});

describe('writeClaim', () => {
  let dir = '';

  afterEach(() => {
    if (dir !== '' && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });

  it('writes atomically without leaving temporary files and overwrites existing claims', () => {
    dir = tempDir();
    writeClaim(dir, claim({ sessionId: 'session-a', file: 'first.ts' }));
    writeClaim(dir, claim({ sessionId: 'session-a', file: 'second.ts' }));

    const claimsDir = join(dir, 'claims');
    const files = readdirSync(claimsDir);
    expect(files).toEqual(['session-a.json']);

    const raw: unknown = JSON.parse(readFileSync(join(claimsDir, 'session-a.json'), 'utf8'));
    expect(typeof raw).toBe('object');
    expect(raw).toMatchObject({ sessionId: 'session-a', file: 'second.ts' });
  });
});

describe('parseBashWriteTargets — Bash 経由の書き込み対象を推定する', () => {
  const cwd = '/repo';

  it('リダイレクト・追記・tee を拾う', () => {
    expect(parseBashWriteTargets('echo x > src/a.ts', cwd)).toEqual(['/repo/src/a.ts']);
    expect(parseBashWriteTargets('echo x >> src/a.ts', cwd)).toEqual(['/repo/src/a.ts']);
    expect(parseBashWriteTargets('echo x >src/a.ts', cwd)).toEqual(['/repo/src/a.ts']);
    expect(parseBashWriteTargets('echo x | tee -a src/a.ts', cwd)).toEqual(['/repo/src/a.ts']);
  });

  it('ヒアドキュメントの書き出し先を拾う', () => {
    expect(parseBashWriteTargets("cat > src/a.ts <<'EOF'\nbody\nEOF", cwd)).toEqual([
      '/repo/src/a.ts',
    ]);
  });

  it('sed -i / cp / mv の書き込み先を拾う', () => {
    expect(parseBashWriteTargets('sed -i "s/a/b/" src/a.ts', cwd)).toEqual(['/repo/src/a.ts']);
    expect(parseBashWriteTargets('sed -i.bak -e s/a/b/ src/a.ts', cwd)).toEqual(['/repo/src/a.ts']);
    // cp / mv は書き込み先（最後の引数）だけが対象。読み取り元は衝突しない。
    expect(parseBashWriteTargets('cp src/a.ts src/b.ts', cwd)).toEqual(['/repo/src/b.ts']);
    expect(parseBashWriteTargets('mv src/a.ts src/b.ts', cwd)).toEqual(['/repo/src/b.ts']);
  });

  it('絶対パスはそのまま、相対パスは cwd 基準で解決する', () => {
    expect(parseBashWriteTargets('echo x > /other/a.ts', cwd)).toEqual(['/other/a.ts']);
    expect(parseBashWriteTargets('echo x > ./a.ts', cwd)).toEqual(['/repo/a.ts']);
  });

  it('推定できない形は返さない（誤検知より偽陰性を選ぶ）', () => {
    // 変数展開・グロブ・プロセス置換は解決できない。
    expect(parseBashWriteTargets('echo x > "$OUT"', cwd)).toEqual([]);
    expect(parseBashWriteTargets('echo x > out/*.ts', cwd)).toEqual([]);
    expect(parseBashWriteTargets('echo x > /dev/null', cwd)).toEqual([]);
    expect(parseBashWriteTargets('cat src/a.ts', cwd)).toEqual([]);
    expect(parseBashWriteTargets('grep -r foo src/', cwd)).toEqual([]);
    // sed に -i が無ければ書き込まない。
    expect(parseBashWriteTargets('sed -n 1p src/a.ts', cwd)).toEqual([]);
    // fd 指定のリダイレクト（2>&1）は書き込み先ではない。
    expect(parseBashWriteTargets('npm test 2>&1', cwd)).toEqual([]);
  });

  it('リダイレクトの有無で本来の書き込み先を落とさない', () => {
    // リダイレクト先が引数列に残ると cp / sed -i の対象を at(-1) が取り違える。
    expect(parseBashWriteTargets('cp a.txt b.txt > /dev/null', cwd)).toEqual(['/repo/b.txt']);
    // 並び順は「リダイレクト先 → コマンドの書き込み先」。集合として一致すればよい。
    expect([...parseBashWriteTargets('sed -i "s/x/y/" file.ts > log.txt', cwd)].sort()).toEqual([
      '/repo/file.ts',
      '/repo/log.txt',
    ]);
  });

  it('fd 付きリダイレクトを書き込み対象にしない', () => {
    // 2>/dev/null は「書き込みではあるがログ用」。実在しないパス /repo/2>/dev/null を
    // 共有台帳へ書かないこと（他セッションが読むゴミになる）。
    expect(parseBashWriteTargets('cp a.txt b.txt 2>/dev/null', cwd)).toEqual(['/repo/b.txt']);
    expect(parseBashWriteTargets('sed -i "s/a/b/" real.ts 2>/dev/null', cwd)).toEqual([
      '/repo/real.ts',
    ]);
    expect(parseBashWriteTargets('sed -i "s/a/b/" real.ts 2>err.log', cwd)).toEqual([
      '/repo/real.ts',
    ]);
  });

  it('sed -i の複数対象をすべて拾う', () => {
    expect(parseBashWriteTargets('sed -i "s/a/b/" a.ts b.ts', cwd)).toEqual([
      '/repo/a.ts',
      '/repo/b.ts',
    ]);
    expect(parseBashWriteTargets('sed -i -e s/a/b/ a.ts b.ts', cwd)).toEqual([
      '/repo/a.ts',
      '/repo/b.ts',
    ]);
  });

  it('ディレクトリ宛ての cp / mv は出力ファイルを列挙する', () => {
    expect(parseBashWriteTargets('cp a.ts b.ts dest/', cwd)).toEqual([
      '/repo/dest/a.ts',
      '/repo/dest/b.ts',
    ]);
    expect(parseBashWriteTargets('mv a.ts dest/', cwd)).toEqual(['/repo/dest/a.ts']);
    // -t / --target-directory は書き込み先が先に来る（末尾は入力元）。
    expect(parseBashWriteTargets('cp -t dest a.ts b.ts', cwd)).toEqual([
      '/repo/dest/a.ts',
      '/repo/dest/b.ts',
    ]);
    expect(parseBashWriteTargets('cp --target-directory=dest a.ts', cwd)).toEqual([
      '/repo/dest/a.ts',
    ]);
    // 値を取るオプションの値（644）を入力元と数えない。
    expect(parseBashWriteTargets('install -m 644 src.ts dest.ts', cwd)).toEqual(['/repo/dest.ts']);
    expect(parseBashWriteTargets('cp -S .bak a.ts dest/', cwd)).toEqual(['/repo/dest/a.ts']);
  });

  it('実在ディレクトリの判定は渡された cwd を基準にする', () => {
    const dir = mkdtempSync('/tmp/anytime-copy-');
    try {
      mkdirSync(join(dir, 'dest'));
      // 末尾 / が無くても実在ディレクトリなら出力ファイルを列挙する。
      expect(parseBashWriteTargets('cp a.ts dest', dir)).toEqual([join(dir, 'dest/a.ts')]);
      // Node プロセスの cwd ではなく cd 後の基準で見る。
      expect(parseBashWriteTargets(`cd ${dir} && cp a.ts dest`, '/repo')).toEqual([
        join(dir, 'dest/a.ts'),
      ]);
      // -T は宛先を通常ファイルとして扱う指定。実在ディレクトリでも展開しない。
      expect(parseBashWriteTargets('mv -T a.ts dest', dir)).toEqual([join(dir, 'dest')]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('BSD 形式の sed -i "" でスクリプトをファイルと誤認しない', () => {
    expect(parseBashWriteTargets("sed -i '' 's/a/b/' src/a.ts", cwd)).toEqual(['/repo/src/a.ts']);
    expect(parseBashWriteTargets("sed -i '' 's/a/b/' a.ts b.ts", cwd)).toEqual([
      '/repo/a.ts',
      '/repo/b.ts',
    ]);
  });

  it('cd で移った先を基準に解決する', () => {
    expect(parseBashWriteTargets('cd packages/foo && sed -i s/a/b/ src/a.ts', cwd)).toEqual([
      '/repo/packages/foo/src/a.ts',
    ]);
    expect(parseBashWriteTargets('cd /other && echo x > a.ts', cwd)).toEqual(['/other/a.ts']);
    // パイプの前段はサブシェルで走るので cd は後段へ効かない。
    expect(parseBashWriteTargets('cd /other | sed -i s/a/b/ a.ts', cwd)).toEqual(['/repo/a.ts']);
    expect(parseBashWriteTargets('cd /other || sed -i s/a/b/ a.ts', cwd)).toEqual(['/other/a.ts']);
    // ';' と改行が連続する複数行表記でも cd は後段へ効く。
    expect(parseBashWriteTargets('cd /other;\nsed -i s/a/b/ a.ts', cwd)).toEqual(['/other/a.ts']);
    // 展開が要る cd 先は解決できない。誤ったパスを台帳へ書くより取りこぼす。
    expect(parseBashWriteTargets('cd "$DIR" && echo x > a.ts', cwd)).toEqual([]);
  });

  it('&> の & とサブシェル内の cd を正しく扱う', () => {
    expect(parseBashWriteTargets('cd sub && echo a &> x.log && echo b > y', cwd)).toEqual([
      '/repo/sub/x.log',
      '/repo/sub/y',
    ]);
    expect(parseBashWriteTargets('echo x | (cd sub && tee b.txt)', cwd)).toEqual(['/repo/sub/b.txt']);
    expect(parseBashWriteTargets('cat <<\\EOF > note.md\necho > z.md\nEOF', cwd)).toEqual(['/repo/note.md']);
  });

  it('パイプラインを挟んでも、その前の cd は後段へ効き続ける', () => {
    expect(parseBashWriteTargets('cd /other && ls | cat; echo x > a.ts', cwd)).toEqual(['/other/a.ts']);
  });

  it('複数の書き込み先を重複なく返す', () => {
    expect(parseBashWriteTargets('echo x > a.ts; echo y > b.ts; echo z >> a.ts', cwd)).toEqual([
      '/repo/a.ts',
      '/repo/b.ts',
    ]);
  });

  test('サブシェルの途中に極端に長い空白があっても時間がかからない', () => {
    const command = `(cd /repo/sub && echo a${' '.repeat(200_000)}b > out.txt )`;
    const start = performance.now();
    expect(parseBashWriteTargets(command, '/repo')).toEqual(['/repo/sub/out.txt']);
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe('evaluateWriteConflict — claim.files と突合する', () => {
  it('他セッションの書き込み対象と一致したら warn', () => {
    const other = claim({ sessionId: 'abcdef123456', files: ['/repo/src/a.ts'] });
    expect(evaluateWriteConflict(['/repo/src/a.ts'], [other]).kind).toBe('warn');
    expect(evaluateWriteConflict(['/repo/src/b.ts'], [other])).toEqual({ kind: 'pass' });
    expect(evaluateWriteConflict([], [other])).toEqual({ kind: 'pass' });
  });

  it('旧形式の claim.file とも突合する（後方互換）', () => {
    const legacy = claim({ sessionId: 'abcdef123456', file: '/repo/src/a.ts' });
    expect(evaluateWriteConflict(['/repo/src/a.ts'], [legacy]).kind).toBe('warn');
  });

  it('evaluateEditGate は claim.files 側の書き込みとも突合する', () => {
    const other = claim({ sessionId: 'abcdef123456', files: ['/repo/src/a.ts'] });
    expect(evaluateEditGate('/repo/src/a.ts', [other]).kind).toBe('warn');
  });
});

describe('レビュー回帰: 複合コマンドの破壊的 git を見落とさない', () => {
  const MY = '/repo';
  const live = [claim({ sessionId: 'other-1', worktree: MY })];
  const gate = (command: string, cwd = MY) => evaluateBashGate(command, live, MY, cwd).kind;

  it.each([
    'cd /repo && git reset --hard',
    'git status && git reset --hard',
    'git fetch; git clean -fd',
    'git fetch\ngit reset --hard',
    'git log | head && git reset --hard',
    '(cd /repo && git reset --hard)',
    'if true; then git reset --hard; fi',
    'git reset \\\n  --hard',
    'npm test 2>&1 && git reset --hard',
    "# don't worry\ngit reset --hard",
    "cat > a.txt <<'EOS'\nbody\nEOS\ngit reset --hard",
    "echo '<<END'\ngit reset --hard\nEND",
    '# <<END\ngit reset --hard\nEND',
    'cat <<< END\ngit reset --hard\nEND',
    'pushd /elsewhere && popd && git reset --hard',
    'cd "$X"; cd /repo && git reset --hard',
    'cd "$X" && git worktree remove --force /repo',
  ])('deny: %s', (command) => {
    expect(gate(command)).toBe('deny');
  });

  it('最も厳しい判定を返す', () => {
    expect(gate('git switch develop && git reset --hard')).toBe('deny');
    expect(gate('git switch develop && git status')).toBe('warn');
  });

  it.each([
    'cd /elsewhere && git reset --hard',
    'echo "git status && git reset --hard"',
    "cat > a.md <<'EOS'\ngit reset --hard\nEOS",
    'cat > a.md <<\\EOS\ngit reset --hard\nEOS',
    "cat > a.md <<'END DOC'\ngit reset --hard\nEND DOC",
    'cat > a.md <<-EOS\n\tgit reset --hard\n\tEOS',
    "git commit -m \"$(cat <<'EOS'\nsay \"x\n; git reset --hard\nEOS\n)\"",
    'cd /elsewhere && npm run build &> build.log && git reset --hard',
    'cd /elsewhere || exit 1; git reset --hard',
    'mkdir -p /elsewhere && cd /elsewhere && git reset --hard',
    'pushd /elsewhere && git reset --hard && popd',
    'tar c . | (cd /elsewhere && git clean -fd)',
    'git status # ; git reset --hard',
    'git commit -m "say \\"x\\"; git reset --hard"',
  ])('pass: %s', (command) => {
    expect(gate(command)).toBe('pass');
  });

  it('サブシェル・パイプ・バックグラウンドの cd は後段へ効かない', () => {
    expect(gate('(cd /elsewhere && ls); git reset --hard')).toBe('deny');
    expect(gate('cd /elsewhere | cat; git reset --hard')).toBe('deny');
    expect(gate('cd /elsewhere & git reset --hard')).toBe('deny');
    expect(gate('cd /usr && ls | cat; git reset --hard')).toBe('pass');
    expect(gate('{ cd /usr; echo ok; } | cat; git reset --hard')).toBe('deny');
    expect(gate('echo x | { cd /usr; cat; }; git reset --hard')).toBe('deny');
    expect(gate('{ cd /usr; echo ok; }; git reset --hard')).toBe('pass');
  });

  it('cd 先を解決できないときは自分の作業ツリーとみなし、警告に留める', () => {
    expect(gate('cd "$DIR" && git reset --hard')).toBe('warn');
    // -C が絶対パスなら cd 先に関係なく対象が決まる
    expect(gate('cd "$DIR" && git -C /repo reset --hard')).toBe('deny');
  });

  it.each([
    'git -C "$WT" reset --hard',
    'git -C ~/other reset --hard',
    'for d in /a /b; do git -C "$d" reset --hard; done',
  ])('-C の値を展開できないときは警告に留める: %s', (command) => {
    expect(gate(command)).toBe('warn');
  });

  it.each([
    'false && cd /elsewhere; git reset --hard',
    'cd /elsewhere || git reset --hard',
    'cd /elsewhere; git reset --hard',
    'if test -d x; then cd /elsewhere; fi; git reset --hard',
  ])('条件付きの cd が実行されない場合も考えて警告する: %s', (command) => {
    expect(gate(command)).toBe('warn');
  });

  it('cd のオプションを行き先と取り違えない', () => {
    expect(gate('cd -- /repo && git reset --hard', '/elsewhere')).toBe('deny');
    expect(gate('cd -P /repo && git reset --hard', '/elsewhere')).toBe('deny');
    expect(gate('cd - && git reset --hard')).toBe('warn');
  });

  it('脱出口は付けたコマンドにだけ効く。先頭に付ければ全体へ効く', () => {
    expect(gate('ANYTIME_AIRSPACE=off cd /repo && git reset --hard')).toBe('pass');
    expect(gate('cd /repo && ANYTIME_AIRSPACE=off git reset --hard')).toBe('pass');
    expect(gate('true; ANYTIME_AIRSPACE=off true; git reset --hard')).toBe('deny');
  });
});

describe('レビュー回帰: サブフォルダからの操作を worktree ルートへ正規化する', () => {
  let root: string;
  let live: AirspaceClaim[];

  beforeEach(() => {
    root = tempDir();
    mkdirSync(join(root, '.git'));
    mkdirSync(join(root, 'packages/foo/src'), { recursive: true });
    writeFileSync(join(root, 'packages/foo/src/a.ts'), '');
    live = [claim({ sessionId: 'other-1', worktree: root })];
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('git checkout <ファイル> は実行ディレクトリ基準で実在を調べる', () => {
    const sub = join(root, 'packages/foo');
    expect(evaluateBashGate('git checkout src/a.ts', live, root, sub).kind).toBe('deny');
    expect(evaluateBashGate('cd packages/foo && git checkout src/a.ts', live, root, root).kind).toBe('deny');
    expect(evaluateBashGate('git checkout develop', live, root, sub).kind).toBe('warn');
  });

  it('git -C <サブフォルダ> は worktree ルートのセッションと突合する', () => {
    const sub = join(root, 'packages/foo');
    expect(evaluateBashGate(`git -C ${sub} reset --hard`, live, '/repo', '/repo').kind).toBe('deny');
    expect(evaluateBashGate('git -C packages -C foo reset --hard', live, root, root).kind).toBe('deny');
  });

  it('入れ子の worktree は外側のセッションと突合しない', () => {
    const inner = join(root, '.worktrees/x');
    mkdirSync(inner, { recursive: true });
    writeFileSync(join(inner, '.git'), 'gitdir: /elsewhere\n');
    expect(evaluateBashGate(`cd ${inner} && git reset --hard`, live, root, root)).toEqual({ kind: 'pass' });
  });
});
