import { isWithinDir } from '../isWithinDir';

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
