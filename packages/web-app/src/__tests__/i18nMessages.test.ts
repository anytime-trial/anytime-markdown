import { createTranslator, IntlErrorCode } from 'next-intl';

import { messagesByLocale, supportedLocales } from '../i18n/messages';

/** メッセージの末端キーを `a.b.c` 形式で列挙する */
function leafKeys(node: unknown, prefix = ''): string[] {
  if (typeof node === 'string') return [prefix];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    leafKeys(value, prefix ? `${prefix}.${key}` : key),
  );
}

/**
 * 実際の next-intl で整形し、発生したエラーコードも返す。
 * 値を渡さないと本番ビルドの next-intl は構文解析を省いて原文を返し、開発ビルドだけが
 * エラーになる。どちらのビルドで走っても解析させるため、空の値を渡す。
 */
function formatWithNextIntl(locale: (typeof supportedLocales)[number], key: string) {
  const errors: string[] = [];
  const t = createTranslator({
    locale,
    messages: messagesByLocale[locale],
    onError: (error) => errors.push(error.code),
  }) as unknown as (key: string, values: Record<string, never>) => string;
  return { text: t(key, {}), errors };
}

/**
 * クライアント（LocaleProvider）とサーバー（request.ts）が参照する単一メッセージ源の回帰テスト。
 * 過去、PrivacyServices 名前空間がクライアント側のマージから漏れてランタイムで
 * MISSING_MESSAGE になった。名前空間の追加漏れ・ja/en ドリフトを検出する。
 */
describe('i18n messagesByLocale', () => {
  test('ja / en に PrivacyServices 名前空間が含まれる', () => {
    expect(messagesByLocale.ja.PrivacyServices?.title).toBeTruthy();
    expect(messagesByLocale.en.PrivacyServices?.title).toBeTruthy();
  });

  test('ja と en のトップレベル名前空間が一致する（ドリフト検出）', () => {
    const jaKeys = Object.keys(messagesByLocale.ja).sort();
    const enKeys = Object.keys(messagesByLocale.en).sort();
    expect(jaKeys).toEqual(enKeys);
  });

  test('press 名前空間も両ロケールに存在する', () => {
    expect(messagesByLocale.ja.press).toBeDefined();
    expect(messagesByLocale.en.press).toBeDefined();
  });

  // 記法の解説文に素の `{ }` を書くと ICU の引数と解釈され、開発ビルドで本文の代わりにキー名が出る。
  test.each(supportedLocales)('%s の全メッセージが ICU 構文として正しい', (locale) => {
    const keys = leafKeys(messagesByLocale[locale]);
    expect(keys.length).toBeGreaterThan(0);
    const invalid = keys.filter((key) =>
      formatWithNextIntl(locale, key).errors.includes(IntlErrorCode.INVALID_MESSAGE),
    );
    expect(invalid).toEqual([]);
  });

  test.each(supportedLocales)('%s の Mermaid 解説は波括弧を文字どおり表示する', (locale) => {
    const { text, errors } = formatWithNextIntl(
      locale,
      'EditorTopics.mermaid.samples.flowchart.note',
    );
    expect(errors).toEqual([]);
    expect(text).toContain('`{ }`');
  });
});
