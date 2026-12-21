import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GIT_PATH_ENV, resetGitExecutableCacheForTest } from '@anytime-markdown/trail-activity/gitExecutable';

import { AgentMappingProvider } from '../providers/AgentMappingProvider';
import { createLocalGitIo } from '../tickets/localGitIo';

/**
 * git をコマンド名で起動せず、絶対パスへ解決してから起動することを確かめる。
 *
 * コマンド名だけだと、Windows はリポジトリ直下に置かれた git.exe を PATH より先に実行する。
 * jest 内の process.env.PATH の変更は子プロセスの探索に届かないため、解決処理が参照する
 * 環境変数で目印付きの git を指し、それが使われたかで判定する。
 */
const posixOnly = process.platform === 'win32' ? describe.skip : describe;

posixOnly('git は resolveGitExecutable で解決した絶対パスで起動する', () => {
  const original = process.env[GIT_PATH_ENV];
  let dir: string;
  let marker: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resolved-git-'));
    marker = path.join(dir, 'executed');
    const exe = path.join(dir, 'git');
    fs.writeFileSync(exe, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
    process.env[GIT_PATH_ENV] = exe;
    resetGitExecutableCacheForTest();
  });

  afterEach(() => {
    if (original === undefined) delete process.env[GIT_PATH_ENV];
    else process.env[GIT_PATH_ENV] = original;
    resetGitExecutableCacheForTest();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(['_fetchWorktrees', '_fetchTodayCommitCount'])('AgentMappingProvider.%s', (method) => {
    const provider = Object.create(AgentMappingProvider.prototype);
    provider.gitRoot = dir;
    provider[method]();
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('createLocalGitIo', async () => {
    await createLocalGitIo(dir).git(['--version']);
    expect(fs.existsSync(marker)).toBe(true);
  });
});
