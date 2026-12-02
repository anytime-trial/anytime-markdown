import { toLimitedResponse } from '../../tools/limitedResponse';

describe('toLimitedResponse', () => {
  test('page が申告した縮退（section_failed）を打ち切りの前に並べて引き継ぐ（K9）', () => {
    const failed = { kind: 'section_failed', sections: ['unreviewed_files'], detail: 'x' } as const;
    const res = toLimitedResponse({ items: ['a'], total: 3, incomplete: [failed] }, 'review_targets');
    expect(res.incomplete).toEqual([failed, { kind: 'truncated_by_limit', unit: 'review_targets', returned: 1, total: 3 }]);
  });

  test('縮退も打ち切りも無ければ incomplete を付けない', () => {
    expect(toLimitedResponse({ items: ['a'], total: 1 }, 'review_targets')).toEqual({ items: ['a'] });
  });
});
