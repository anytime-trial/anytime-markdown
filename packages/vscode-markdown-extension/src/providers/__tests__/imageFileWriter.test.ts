import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { writeNewImageFile } from '../imageFileWriter';

describe('writeNewImageFile', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'image-file-writer-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes a new file with its original name', () => {
    expect(writeNewImageFile(root, 'paste.png', Buffer.from('new'))).toBe('paste.png');
    expect(fs.readFileSync(path.join(root, 'paste.png'), 'utf8')).toBe('new');
  });

  it('adds -1 and preserves the existing file', () => {
    fs.writeFileSync(path.join(root, 'paste.png'), 'old');
    expect(writeNewImageFile(root, 'paste.png', Buffer.from('new'))).toBe('paste-1.png');
    expect(fs.readFileSync(path.join(root, 'paste.png'), 'utf8')).toBe('old');
    expect(fs.readFileSync(path.join(root, 'paste-1.png'), 'utf8')).toBe('new');
  });

  it('adds -2 when -1 also exists', () => {
    fs.writeFileSync(path.join(root, 'paste.png'), 'old');
    fs.writeFileSync(path.join(root, 'paste-1.png'), 'also old');
    expect(writeNewImageFile(root, 'paste.png', Buffer.from('new'))).toBe('paste-2.png');
    expect(fs.readFileSync(path.join(root, 'paste-1.png'), 'utf8')).toBe('also old');
  });

  it('adds a suffix to a name without an extension', () => {
    fs.writeFileSync(path.join(root, 'image'), 'old');
    expect(writeNewImageFile(root, 'image', Buffer.from('new'))).toBe('image-1');
  });

  it.each(['a/b.png', 'a\\b.png', '.hidden.png'])('rejects invalid name %s', fileName => {
    expect(() => writeNewImageFile(root, fileName, Buffer.from('new'))).toThrow();
  });

  it('creates the directory when absent', () => {
    const dir = path.join(root, 'nested', 'images');
    expect(writeNewImageFile(dir, 'image.png', Buffer.from('new'))).toBe('image.png');
    expect(fs.readFileSync(path.join(dir, 'image.png'), 'utf8')).toBe('new');
  });
});
