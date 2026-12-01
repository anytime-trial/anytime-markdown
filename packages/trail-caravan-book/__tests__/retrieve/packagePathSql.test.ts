import { packagePathCondition } from '../../src/retrieve/packagePathSql';

describe('packagePathCondition', () => {
  test('packages/<pkg>/ の前方一致を LIKE で返す', () => {
    expect(packagePathCondition('rf.target_file_path', 'mcp-trail')).toEqual({
      sql: "rf.target_file_path LIKE ? ESCAPE '\\'",
      params: ['packages/mcp-trail/%'],
    });
  });

  test('LIKE のワイルドカードと ESCAPE 文字をエスケープする', () => {
    expect(packagePathCondition('p', 'a_b%c\\d').params).toEqual(['packages/a\\_b\\%c\\\\d/%']);
  });

  test('前後の / を除いて 1 セグメントとして扱う', () => {
    expect(packagePathCondition('p', '/web-app/').params).toEqual(['packages/web-app/%']);
  });
});
