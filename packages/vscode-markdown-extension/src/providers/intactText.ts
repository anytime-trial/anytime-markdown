/** 読み書きに使う口。VS Code の API を呼び出し側が渡す。 */
export interface TextCodec {
  readFile(filePath: string): PromiseLike<Uint8Array>;
  decode(bytes: Uint8Array, encoding: string): PromiseLike<string>;
  encode(text: string, encoding: string): PromiseLike<Uint8Array>;
}

/** 指定した文字コードで読むと内容が失われるファイル。書き戻すと元の文字を復元できない。 */
export class UndecodableTextError extends Error {
  override readonly name = 'UndecodableTextError';
  constructor(readonly filePath: string, readonly encoding: string) {
    super(`${filePath} cannot be decoded as ${encoding} without losing characters`);
  }
}

const REPLACEMENT_CHARACTER = '\uFFFD';

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/**
 * ディスクの内容を、書き戻しても文字が失われない場合だけ返す。
 *
 * VS Code は文字コードの自動判定を既定で行わないので、Shift_JIS などのファイルは UTF-8 として
 * 置換文字を含んで読める。それを編集して保存すると、元の文字は戻せない。
 *
 * 置換文字があるときだけ符号化し直して比べる。置換文字そのものを本文に含む正しいファイルは
 * 元のバイト列に戻り、失われたファイルは戻らない。
 */
export async function readIntactText(filePath: string, encoding: string, codec: TextCodec): Promise<string> {
  const bytes = await codec.readFile(filePath);
  const text = await codec.decode(bytes, encoding);
  if (text.includes(REPLACEMENT_CHARACTER) && !sameBytes(await codec.encode(text, encoding), bytes)) {
    throw new UndecodableTextError(filePath, encoding);
  }
  return text;
}
