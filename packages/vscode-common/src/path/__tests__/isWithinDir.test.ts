import { isWithinDir, trimTrailingSeparators } from '../isWithinDir';

const pathForms = [
  { name: 'POSIX', root: '/home/u/dev/repo', sep: '/', linuxChild: true },
  { name: 'Windows drive', root: 'C:\\dev\\repo', sep: '\\', linuxChild: false },
  { name: 'lowercase drive', root: 'c:\\dev\\repo', sep: '\\', linuxChild: false },
  { name: 'Git Bash', root: '/c/dev/repo', sep: '/', linuxChild: true },
  { name: 'WSL', root: '/mnt/c/dev/repo', sep: '/', linuxChild: true },
  { name: 'UNC', root: '\\\\server\\share\\repo', sep: '\\', linuxChild: false },
  { name: 'Windows trailing separator', root: 'C:\\dev\\repo\\', sep: '\\', linuxChild: false },
  { name: 'POSIX trailing separator', root: '/home/u/dev/repo/', sep: '/', linuxChild: true },
] as const;

describe.each(['win32', 'linux'] as const)('isWithinDir on %s', (platform) => {
  test.each(pathForms)('$name: same directory', ({ root }) => {
    expect(isWithinDir(root, root, platform)).toBe(true);
  });

  test.each(pathForms)('$name: child directory', ({ root, sep, linuxChild }) => {
    const child = `${root}${root.endsWith(sep) ? '' : sep}sub`;
    expect(isWithinDir(child, root, platform)).toBe(platform === 'win32' || linuxChild);
  });

  test.each(pathForms)('$name: sibling with matching prefix', ({ root, sep }) => {
    const sibling = `${root.replace(/[\\/]$/, '')}-other${sep}sub`;
    expect(isWithinDir(sibling, root, platform)).toBe(false);
  });

  test.each(pathForms)('$name: unrelated directory', ({ root, sep }) => {
    expect(isWithinDir(`${sep}elsewhere${sep}sub`, root, platform)).toBe(false);
  });
});

test('win32: mixed separators, drive case, and root boundaries', () => {
  expect(isWithinDir('c:/dev/repo\\sub', 'C:\\dev\\repo', 'win32')).toBe(true);
  expect(isWithinDir('C:\\dev\\repo-other\\sub', 'C:\\dev\\repo', 'win32')).toBe(false);
  expect(isWithinDir('C:\\sub', 'C:\\', 'win32')).toBe(true);
  expect(isWithinDir('/sub', '/', 'linux')).toBe(true);
});

test('win32: .. を正規化してから判定し、UNC ルートの配下を含む', () => {
  expect(isWithinDir('C:\\repo\\..\\other', 'C:\\repo', 'win32')).toBe(false);
  expect(isWithinDir('C:\\repo\\a\\..\\b', 'C:\\repo', 'win32')).toBe(true);
  expect(isWithinDir('\\\\server\\share\\x', '\\\\server\\share\\', 'win32')).toBe(true);
});

test('win32: Git Bash 形式は Windows 形式と同一視しない（変換は呼び出し側の責務）', () => {
  expect(isWithinDir('/c/dev/repo/sub', 'C:\\dev\\repo', 'win32')).toBe(false);
});

test.each([
  ['/home/u/repo/', 'linux', '/home/u/repo'],
  ['/', 'linux', '/'],
  ['C:\\repo\\', 'win32', 'C:\\repo'],
  ['C:\\repo/', 'win32', 'C:\\repo'],
  ['C:\\', 'win32', 'C:\\'],
  ['\\\\server\\share\\', 'win32', '\\\\server\\share\\'],
  ['/home/u/a\\', 'linux', '/home/u/a\\'],
] as const)('trimTrailingSeparators(%j, %s) は %j', (input, platform, expected) => {
  expect(trimTrailingSeparators(input, platform)).toBe(expected);
});
