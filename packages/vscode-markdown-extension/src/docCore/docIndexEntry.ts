/** フォルダ索引生成用の子プロセスエントリ。 */
import { generateDocsRootIndexes } from '@anytime-markdown/markdown-catalog';

async function main(): Promise<void> {
  const docsRoot = process.env.ANYTIME_MARKDOWN_DOCS_ROOT;
  if (!docsRoot) {
    process.stderr.write('[doc-index] missing ANYTIME_MARKDOWN_DOCS_ROOT\n');
    process.exit(2);
  }
  const docIndexes = generateDocsRootIndexes({
    docsRoot,
    onWarn: (message) => process.stderr.write(`${message}\n`),
  });
  process.stdout.write(JSON.stringify({ docIndexes }) + '\n');
}

main().catch((err) => {
  process.stderr.write(`[doc-index] failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
