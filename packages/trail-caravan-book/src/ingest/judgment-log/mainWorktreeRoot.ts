import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * git worktree のパスを、その main checkout のルートへ解決する（spec 31.trail/24 §6.2 の T5 リスク対応）。
 *
 * 判断ログ（log.md）は docsRoot 全体で共有され、取り込みは指示の workspace_path に trail-server の
 * gitRoot を入れる。エージェントが worktree で動くと、読み手（list_open_instructions）が比べる
 * workspacePath は worktree のパスになり、同じリポジトリの指示が 1 件も見えなくなる。取り込み側と
 * 読み手の両方でこの関数を通し、worktree と main checkout を同じワークスペースとして扱う。
 *
 * `git rev-parse` を起動せずに `.git` ファイルの `gitdir:` と `commondir` だけを読む（読み手は
 * MCP ツールの呼び出しごとに走るため）。読めない・形が違うときは入力をそのまま返す（fail-open:
 * 解決できないことで一覧を失敗させない。比較は呼び出し側が生のパスでも行う）。
 */
export function resolveMainWorktreeRoot(dir: string): string {
  if (dir === '') return dir;
  try {
    const dotGit = path.join(dir, '.git');
    if (!fs.existsSync(dotGit) || fs.statSync(dotGit).isDirectory()) return dir;
    const gitdirLine = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim();
    if (!gitdirLine) return dir;
    const gitdir = path.resolve(dir, gitdirLine);
    const commondirFile = path.join(gitdir, 'commondir');
    // commondir が無い gitdir は worktree ではない（submodule など）
    if (!fs.existsSync(commondirFile)) return dir;
    const commonDir = path.resolve(gitdir, fs.readFileSync(commondirFile, 'utf8').trim());
    // bare リポジトリの worktree は main checkout を持たない
    if (path.basename(commonDir) !== '.git') return dir;
    return path.dirname(commonDir);
  } catch (err) {
    console.warn(
      `[${new Date().toISOString()}] [WARN] [trail-caravan-book] resolveMainWorktreeRoot failed for ${dir}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return dir;
  }
}
