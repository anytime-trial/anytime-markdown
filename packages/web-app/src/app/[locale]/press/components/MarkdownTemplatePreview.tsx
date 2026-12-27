'use client';

import { getMarkdownAllTemplate } from '@anytime-markdown/markdown-editor/templates';

import MarkdownContentView from '../../components/MarkdownContentView';
import { useLocaleSwitch } from '../../LocaleProvider';

interface MarkdownTemplatePreviewProps {
  minHeight?: string;
  showFrontmatter?: boolean;
}

export default function MarkdownTemplatePreview({
  minHeight,
  showFrontmatter,
}: Readonly<MarkdownTemplatePreviewProps>) {
  const { locale } = useLocaleSwitch();
  // Why not: S3 の文書を取得しない。S3 の整理で紙面が壊れるため
  const content = getMarkdownAllTemplate(locale);

  return (
    <MarkdownContentView
      content={content}
      contentKey={locale}
      untrustedContent={false}
      minHeight={minHeight}
      showFrontmatter={showFrontmatter}
    />
  );
}
