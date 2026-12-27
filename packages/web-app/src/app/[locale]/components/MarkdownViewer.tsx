'use client';

import type { MeasurePreset } from '@anytime-markdown/markdown-editor/utils/measure-preset';
import { Alert, Box, Button, CircularProgress } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useLocaleSwitch } from '../LocaleProvider';
import MarkdownContentView from './MarkdownContentView';
import StaticMarkdownHtml from './StaticMarkdownHtml';

/** 本文取得の失敗を、どのキー・どの経路で落ちたかが分かる形で残す */
function logContentFetchFailure(docKey: string, apiPath: string, cause: unknown): void {
  console.warn(
    `[${new Date().toISOString()}] [WARN] [MarkdownViewer] content fetch failed: key=${docKey} path=${apiPath}`,
    cause instanceof Error ? cause.stack : cause,
  );
}

interface MarkdownViewerProps {
  /** S3 ドキュメントキー（デコード済み、例: "docs/markdownAll/markdownAll.ja.md"） */
  docKey: string;
  /** ロケール別の docKey マップ（例: { en: "docs/markdownAll/markdownAll.en.md" }）。未指定ロケールは docKey を使用 */
  docKeyByLocale?: Partial<Record<string, string>>;
  /** コンテナの最小高さ */
  minHeight?: string;
  /** エディタの高さ（px） */
  editorHeight?: number;
  /** スクロールなしで全体表示 */
  noScroll?: boolean;
  /** コンテンツ取得APIのパス（デフォルト: '/api/docs/content'） */
  contentApiPath?: string;
  /** フロントマターブロックの表示（デフォルト: false） */
  showFrontmatter?: boolean;
  /** エディタ下部の追加オフセット（px） */
  bottomOffset?: number;
  /** ロケール別キーが見つからない場合のフォールバックキー（言語サフィックスなしファイル等） */
  fallbackDocKey?: string;
  /** read-only・最小（ツールバー/ステータスバー非表示）の Web Component 表示にする（report 記事等）。 */
  minimal?: boolean;
  /** 本文カラム幅（measure）プリセット。未指定時は既定（standard）。report 記事は "wide" 等を指定。 */
  measure?: MeasurePreset;
  /**
   * サーバ側で生成済みの本文 HTML。対話ビューアは `ssr: false` でサーバ側に何も出さないため、
   * これを渡した呼び出し元だけが「クローラと初回表示に本文が届く」状態になる。
   */
  staticHtml?: string;
}

export default function MarkdownViewer({ docKey, docKeyByLocale, minHeight = '60vh', editorHeight, noScroll, contentApiPath = '/api/docs/content', showFrontmatter, bottomOffset: _bottomOffset, fallbackDocKey, minimal, measure, staticHtml }: Readonly<MarkdownViewerProps>) {
  const t = useTranslations('Landing');
  const { locale } = useLocaleSwitch();

  // ロケールに応じた docKey を決定
  const resolvedDocKey = docKeyByLocale?.[locale] ?? docKey;

  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const editorKeyRef = useRef(0);

  const fetchContent = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${contentApiPath}?key=${encodeURIComponent(resolvedDocKey)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      setContent(text);
      editorKeyRef.current += 1;
    } catch (e: unknown) {
      // 静的本文がある画面では取得失敗が warning 止まりになる（読者から見て本文は読める）。
      // ここで握り潰すと「本文は出ているが対話ビューアへ一度も昇格していない」状態が
      // 痕跡を残さず恒久化するため、必ず識別子付きで残す。
      logContentFetchFailure(resolvedDocKey, contentApiPath, e);
      // ロケール別キーで失敗した場合、フォールバックキー（言語サフィックスなしファイル）を試行
      if (fallbackDocKey) {
        try {
          const res = await fetch(`${contentApiPath}?key=${encodeURIComponent(fallbackDocKey)}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = await res.text();
          setContent(text);
          editorKeyRef.current += 1;
          return;
        } catch (fallbackError: unknown) {
          logContentFetchFailure(fallbackDocKey, contentApiPath, fallbackError);
        }
      }
      setError(t('docsViewLoadError'));
    } finally {
      setLoading(false);
    }
  }, [resolvedDocKey, fallbackDocKey, contentApiPath, t]);

  useEffect(() => {
    void fetchContent();
  }, [fetchContent]);

  // サーバ生成の本文がある間はスピナーを出さない。ここがサーバの返す HTML そのものなので、
  // スピナーに差し替えるとクローラの見る本文が消える（この画面が空ページ化していた原因）。
  if (loading) {
    if (staticHtml) return <StaticMarkdownHtml html={staticHtml} />;
    return (
      <Box
        sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight }}
        role="status"
        aria-busy="true"
        data-state="loading"
      >
        <CircularProgress aria-label="Loading" />
      </Box>
    );
  }

  if (error || content === null) {
    // 本文が既にサーバ側で描画されている場合、取得失敗は「対話ビューアへ昇格できない」
    // 縮退でしかない。本文を消してエラーだけ出すと読める記事が読めなくなるため、
    // 本文は残したまま失敗を告知する（黙って握り潰さない）。
    const severity = staticHtml ? 'warning' : 'error';
    return (
      <>
        <Box sx={{ px: 3, py: 4 }} data-state="error">
          <Alert
            severity={severity}
            action={
              <Button color="inherit" size="small" onClick={fetchContent}>
                {t('docsViewRetry')}
              </Button>
            }
          >
            {error ?? t('docsViewLoadError')}
          </Alert>
        </Box>
        {staticHtml && <StaticMarkdownHtml html={staticHtml} />}
      </>
    );
  }

  // S3 本文は他者が書き換えられる領域なので、本文ノードへ data-untrusted-content を付ける（境界属性。サニタイズの代替ではない）
  return (
    <MarkdownContentView
      content={content}
      contentKey={editorKeyRef.current}
      untrustedContent
      minHeight={minHeight}
      editorHeight={editorHeight}
      noScroll={noScroll}
      showFrontmatter={showFrontmatter}
      minimal={minimal}
      measure={measure}
      staticHtml={staticHtml}
    />
  );
}
