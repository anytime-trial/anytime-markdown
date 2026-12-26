import * as fs from 'node:fs';
import * as path from 'node:path';

import { isWithinRoot } from '../utils/linkedMdFs';

/**
 * 画像を新しいファイルとして書き、実際に書いたファイル名を返す。同名があれば `-1`・`-2` … を付ける。
 *
 * 秒単位の名前（paste-YYYYMMDD-HHMMSS 等）や同名のドロップで既存の画像を上書きしないため、
 * 存在確認ではなく排他作成（flag 'wx'）で競合を判定する。
 */
export function writeNewImageFile(dir: string, fileName: string, data: Uint8Array): string {
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.startsWith('.')) {
    throw new Error('Invalid filename');
  }

  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - ext.length);

  for (let suffix = 0; suffix <= 1000; suffix += 1) {
    const candidate = suffix === 0 ? fileName : `${stem}-${suffix}${ext}`;
    try {
      fs.writeFileSync(path.join(dir, candidate), data, { flag: 'wx' });
      return candidate;
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'EEXIST') {
        continue;
      }
      throw err;
    }
  }

  throw new Error('No available image filename');
}

/** 上書きを許す画像の拡張子。 */
const OVERWRITABLE_IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif',
]);

function isImagePath(target: string): boolean {
  return OVERWRITABLE_IMAGE_EXTENSIONS.has(path.extname(target).toLowerCase());
}

/**
 * 画像の上書き先を検査し、実体の絶対パスを返す。許さない指定には例外を投げる。
 *
 * 上書きできるのは、文書フォルダ配下に既にある画像ファイルだけ。指定は webview から届くため、
 * 配下にあるというだけでは、フックや設定ファイルを任意のバイト列で書き換えられる。
 * symlink はリンク先の実体で検査する。
 *
 * @param docDir 文書のあるフォルダ（絶対パス）
 * @param rawPath webview が送った画像のパス（URL エンコードとクエリを含みうる）
 */
export function resolveImageOverwriteTarget(docDir: string, rawPath: string): string {
  let relPath: string;
  try {
    relPath = decodeURIComponent(rawPath.split(/[?#]/)[0]);
  } catch {
    throw new Error('Invalid image path');
  }
  if (!relPath || relPath.includes('\0')) { throw new Error('Invalid image path'); }

  const absPath = path.resolve(docDir, relPath);
  if (!isWithinRoot(absPath, docDir)) { throw new Error('Path traversal detected'); }
  if (!isImagePath(absPath)) { throw new Error('Not an image file'); }

  let realPath: string;
  let realDocDir: string;
  try {
    realPath = fs.realpathSync(absPath);
    realDocDir = fs.realpathSync(docDir);
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
      throw new Error('Image not found');
    }
    throw err;
  }
  if (!isWithinRoot(realPath, realDocDir)) { throw new Error('Path traversal detected'); }
  if (!isImagePath(realPath)) { throw new Error('Not an image file'); }
  if (!fs.statSync(realPath).isFile()) { throw new Error('Image not found'); }
  return realPath;
}

/**
 * 文書フォルダ配下の既存の画像ファイルを上書きする（{@link resolveImageOverwriteTarget} の検査を通す）。
 *
 * 検査の後に対象が消される・symlink に差し替えられる場合に備え、新規作成せず、symlink をたどらずに
 * 開く。開いたものが通常のファイルであることを確かめてから、その記述子へ書く。
 * 途中のフォルダの差し替えまでは防がない（文書フォルダへ書ける相手が前提になるため）。
 */
export function overwriteExistingImageFile(docDir: string, rawPath: string, data: Uint8Array): void {
  const target = resolveImageOverwriteTarget(docDir, rawPath);
  // O_NOFOLLOW は Windows に無い（undefined）。その場合は付けない
  const fd = fs.openSync(target, fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    if (!fs.fstatSync(fd).isFile()) { throw new Error('Image not found'); }
    fs.ftruncateSync(fd);
    fs.writeFileSync(fd, data);
  } finally {
    fs.closeSync(fd);
  }
}
