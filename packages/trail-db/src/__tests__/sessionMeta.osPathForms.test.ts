import { deriveRepoNameFromCwd } from '../sessionMeta';

const pathForms = [
  ['POSIX', '/home/u/dev/repo', '/'],
  ['Windows drive', 'C:\\dev\\repo', '\\'],
  ['lowercase drive', 'c:\\dev\\repo', '\\'],
  ['Git Bash', '/c/dev/repo', '/'],
  ['WSL', '/mnt/c/dev/repo', '/'],
  ['UNC', '\\\\server\\share\\repo', '\\'],
  ['Windows trailing separator', 'C:\\dev\\repo\\', '\\'],
  ['POSIX trailing separator', '/home/u/dev/repo/', '/'],
] as const;

test.each(pathForms)('%s: derives repo name', (_name, cwd) => {
  expect(deriveRepoNameFromCwd(cwd, () => false)).toBe('repo');
});

test.each(pathForms)('%s: derives repo name from worktree', (_name, cwd, sep) => {
  const worktree = `${cwd}${cwd.endsWith(sep) ? '' : sep}.worktrees${sep}feat`;
  expect(deriveRepoNameFromCwd(worktree, () => false)).toBe('repo');
});
