import { createHash } from 'node:crypto';

/** 判定が引用した規範文書 1 件の版。blob は git の blob ハッシュ（読めなければ null） */
export interface DoctrineVersion {
  readonly doc_path: string;
  readonly blob: string | null;
}

/**
 * `git hash-object --no-filters` と同じ blob ハッシュ（SHA-1 of `blob <bytes>\0<content>`）。
 *
 * git コマンドを呼ばずに計算するのは、規範文書が git 管理外の場所にあっても版を残せるようにするため。
 * また、記録のたびに子プロセスを起こさないため。
 */
export function gitBlobHash(content: Buffer): string {
  return createHash('sha1') // NOSONAR(typescript:S4790): git hash-object 互換の blob ID
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest('hex');
}

/**
 * 引用した文書ごとに、記録時点の作業ツリー上の内容から版を取る（判定 #135 の決定）。
 *
 * HEAD の blob ではなく作業ツリーを使う。未コミットの文書を引用した判定でも、実際に読んだ版と一致させるため。
 * 同じ文書の重複引用は初出の 1 件にまとめる。読めない文書は blob を null にして残す。
 * 黙って落とすと「版が取れなかった」事実が監査から消えるため。
 */
export function collectDoctrineVersions(
  citations: ReadonlyArray<{ readonly docPath: string }>,
  readBytes: (docPath: string) => Buffer | null,
): DoctrineVersion[] {
  const seen = new Set<string>();
  const versions: DoctrineVersion[] = [];
  for (const { docPath } of citations) {
    if (seen.has(docPath)) continue;
    seen.add(docPath);
    const content = readBytes(docPath);
    versions.push({ doc_path: docPath, blob: content === null ? null : gitBlobHash(content) });
  }
  return versions;
}
