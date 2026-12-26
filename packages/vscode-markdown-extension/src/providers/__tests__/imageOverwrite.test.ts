import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { overwriteExistingImageFile, resolveImageOverwriteTarget } from '../imageFileWriter';

describe('resolveImageOverwriteTarget', () => {
  let root: string;
  let docDir: string;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'image-overwrite-')));
    docDir = path.join(root, 'docs');
    fs.mkdirSync(path.join(docDir, 'images'), { recursive: true });
    fs.writeFileSync(path.join(docDir, 'images', 'a.png'), 'old');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('resolves an existing image under the document folder', () => {
    expect(resolveImageOverwriteTarget(docDir, 'images/a.png')).toBe(path.join(docDir, 'images', 'a.png'));
  });

  it('ignores a query string', () => {
    expect(resolveImageOverwriteTarget(docDir, 'images/a.png?t=1')).toBe(path.join(docDir, 'images', 'a.png'));
  });

  // `images/a%20b.png` の切り抜きが、`a%20b.png` という別のファイルを作っていた
  it('decodes a URL-encoded path', () => {
    fs.writeFileSync(path.join(docDir, 'images', 'a b.png'), 'old');
    expect(resolveImageOverwriteTarget(docDir, 'images/a%20b.png')).toBe(path.join(docDir, 'images', 'a b.png'));
  });

  // 文書フォルダ配下なら、フックや設定ファイルも任意のバイト列で上書きできた
  it.each(['.git/hooks/pre-commit', '.vscode/settings.json', 'doc.md', 'images/a.png.sh'])(
    'rejects a file that is not an image: %s',
    (target) => {
      fs.mkdirSync(path.dirname(path.join(docDir, target)), { recursive: true });
      fs.writeFileSync(path.join(docDir, target), 'x');
      expect(() => resolveImageOverwriteTarget(docDir, target)).toThrow('Not an image file');
    },
  );

  it('rejects an image that does not exist', () => {
    expect(() => resolveImageOverwriteTarget(docDir, 'images/new.png')).toThrow('Image not found');
  });

  it('rejects a path outside the document folder', () => {
    fs.writeFileSync(path.join(root, 'outside.png'), 'x');
    expect(() => resolveImageOverwriteTarget(docDir, '../outside.png')).toThrow('Path traversal detected');
    expect(() => resolveImageOverwriteTarget(docDir, '%2e%2e/outside.png')).toThrow('Path traversal detected');
  });

  it('rejects a symlink that leaves the document folder', () => {
    fs.writeFileSync(path.join(root, 'outside.png'), 'x');
    fs.symlinkSync(path.join(root, 'outside.png'), path.join(docDir, 'images', 'link.png'));
    expect(() => resolveImageOverwriteTarget(docDir, 'images/link.png')).toThrow('Path traversal detected');
  });

  it('rejects an image-named symlink to a file that is not an image', () => {
    fs.writeFileSync(path.join(docDir, 'settings.json'), 'x');
    fs.symlinkSync(path.join(docDir, 'settings.json'), path.join(docDir, 'images', 'link.png'));
    expect(() => resolveImageOverwriteTarget(docDir, 'images/link.png')).toThrow('Not an image file');
  });

  it('rejects a directory', () => {
    fs.mkdirSync(path.join(docDir, 'dir.png'));
    expect(() => resolveImageOverwriteTarget(docDir, 'dir.png')).toThrow('Image not found');
  });

  it('rejects a malformed encoding', () => {
    expect(() => resolveImageOverwriteTarget(docDir, 'images/%E0%A4%A.png')).toThrow('Invalid image path');
  });
});

describe('overwriteExistingImageFile', () => {
  let docDir: string;

  beforeEach(() => {
    docDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'image-overwrite-write-')));
    fs.writeFileSync(path.join(docDir, 'a.png'), 'old content that is longer');
  });

  afterEach(() => {
    fs.rmSync(docDir, { recursive: true, force: true });
  });

  it('replaces the whole content of the existing image', () => {
    overwriteExistingImageFile(docDir, 'a.png', Buffer.from('new'));
    expect(fs.readFileSync(path.join(docDir, 'a.png'), 'utf8')).toBe('new');
  });

  it('does not create a file that does not exist', () => {
    expect(() => overwriteExistingImageFile(docDir, 'b.png', Buffer.from('new'))).toThrow('Image not found');
    expect(fs.existsSync(path.join(docDir, 'b.png'))).toBe(false);
  });
});
