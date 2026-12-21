import { listAllObjects } from '../../lib/s3List';

jest.mock('@aws-sdk/client-s3', () => ({
  ListObjectsV2Command: jest.fn().mockImplementation((input: unknown) => ({ input })),
}));

describe('listAllObjects（レビュー指摘 #15）', () => {
  it('IsTruncated が false になるまで NextContinuationToken で続きを取る', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce({ Contents: [{ Key: 'docs/a.md' }], IsTruncated: true, NextContinuationToken: 't1' })
      .mockResolvedValueOnce({ Contents: [{ Key: 'docs/b.md' }], IsTruncated: true, NextContinuationToken: 't2' })
      .mockResolvedValueOnce({ Contents: [{ Key: 'docs/c.md' }], IsTruncated: false });

    const objects = await listAllObjects({ send }, 'bucket', 'docs/');

    expect(objects.map((o) => o.Key)).toEqual(['docs/a.md', 'docs/b.md', 'docs/c.md']);
    expect(send.mock.calls.map(([cmd]) => cmd.input.ContinuationToken)).toEqual([undefined, 't1', 't2']);
    expect(send.mock.calls[0][0].input).toMatchObject({ Bucket: 'bucket', Prefix: 'docs/' });
  });

  it('IsTruncated なのにトークンが無い応答で止まる', async () => {
    const send = jest.fn().mockResolvedValue({ Contents: [{ Key: 'docs/a.md' }], IsTruncated: true });
    await expect(listAllObjects({ send }, 'bucket', 'docs/')).rejects.toThrow('continuation token');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
