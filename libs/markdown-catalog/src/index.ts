// @anytime-markdown/markdown-catalog — フォルダ索引生成

export { parseMatter, stringifyMatter } from './parseMatter';

export { RELATION_TYPES, DEFAULT_RELATION_TYPE, isRelationType, coerceRelationType } from './relations';

// folderIndex（index.<lang>.md の冪等生成）
export {
  generateDocIndexes,
  isSameIgnoringDate,
  isIndexName,
  isoDateJst,
  type GenerateDocIndexesOptions,
  type GenerateDocIndexesResult,
} from './folderIndex/generateDocIndexes';
export {
  buildFolderIndexMarkdown,
  truncateExcerpt,
  formatRelated,
  type FolderIndexEntry,
  type FolderIndexChild,
  type BuildFolderIndexInput,
} from './folderIndex/buildFolderIndex';
export {
  DOC_INDEX_SCOPES,
  generateDocsRootIndexes,
  type DocsRootIndexesOptions,
} from './folderIndex/docsRootIndexes';
