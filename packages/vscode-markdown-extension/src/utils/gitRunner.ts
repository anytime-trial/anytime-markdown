import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { resolveGitExecutable } from '@anytime-markdown/process-core';

const execFileAsync = promisify(execFile);

/** git log / show の出力を受けるための上限（既定の 1MB では大きなファイルの `git show` が失敗する） */
const MAX_BUFFER_BYTES = 10 * 1024 * 1024;

/**
 * git を絶対パスで実行して stdout を返す（`TimelineProvider` へ渡す `GitRunner`）。
 * コマンド名だけで起動すると、Windows は cwd を PATH より先に探すので、開いたリポジトリ内の `git.exe` が実行され得る。
 */
export async function runGit(args: readonly string[], cwd: string): Promise<string> {
	const { stdout } = await execFileAsync(resolveGitExecutable(), [...args], {
		cwd,
		encoding: 'utf-8',
		maxBuffer: MAX_BUFFER_BYTES,
	});
	return stdout;
}
