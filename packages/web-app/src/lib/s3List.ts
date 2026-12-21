import { ListObjectsV2Command, type ListObjectsV2CommandOutput, type _Object } from '@aws-sdk/client-s3';

interface ListClient {
  send(command: ListObjectsV2Command): Promise<Pick<ListObjectsV2CommandOutput, 'Contents' | 'IsTruncated' | 'NextContinuationToken'>>;
}

/**
 * prefix 配下のオブジェクトを全件返す。
 *
 * ListObjectsV2 は 1 回で最大 1,000 件しか返さないため、IsTruncated の間は
 * NextContinuationToken で続きを取る。1 回だけ呼ぶと 1,001 件目以降を黙って落とす。
 */
export async function listAllObjects(client: ListClient, bucket: string, prefix: string): Promise<_Object[]> {
  const objects: _Object[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
    );
    objects.push(...(page.Contents ?? []));
    if (!page.IsTruncated) return objects;
    token = page.NextContinuationToken;
    // 続きがあると言いながらトークンが無い応答で、同じページを取り続けないようにする
    if (!token) throw new Error(`S3 list of ${prefix} is truncated without a continuation token`);
  } while (token);
  return objects;
}
