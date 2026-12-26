import { type TrailView, trailEmbedUrl } from '../../../../lib/trailSite';
import { useLocaleSwitch } from '../../LocaleProvider';
import { useThemeMode } from '../../providers';
import styles from '../press.module.css';

interface TrailEmbedProps {
  view: TrailView;
  title: string;
}

/**
 * trail-web のビューアの埋め込み。紙面の上でそのまま操作できる。
 *
 * trail-web が許可したオリジン（TRAIL_EMBED_ALLOWED_ORIGINS）以外では、ブラウザが表示を拒否する。
 */
export function TrailEmbed({ view, title }: Readonly<TrailEmbedProps>) {
  const { locale } = useLocaleSwitch();
  const { themeMode } = useThemeMode();
  const src = trailEmbedUrl(view, locale, themeMode);
  return (
    // key: src の書き換えは親ページの履歴に積まれるので、URL が変わったら要素ごと作り直す
    // sandbox: トップレベル遷移とフォーム送信を落とす。ポップアップはドキュメントリンク（GitHub）、
    // ダウンロードは CSV の書き出し、clipboard-write は ID とパスのコピーに要る
    <iframe
      key={src}
      className={styles.trailIframe}
      src={src}
      title={title}
      loading="lazy"
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads"
      allow="clipboard-write"
      referrerPolicy="no-referrer"
    />
  );
}
