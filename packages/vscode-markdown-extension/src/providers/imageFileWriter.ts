import * as fs from 'node:fs';
import * as path from 'node:path';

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
