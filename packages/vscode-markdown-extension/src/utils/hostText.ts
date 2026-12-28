export const HOST_TEXT = {
  docIndexUntrusted: {
    ja: 'Anytime Markdown: ワークスペースが信頼されていないため doc index を実行できません。',
    en: 'Anytime Markdown: Cannot run the document index in an untrusted workspace.',
  },
  docsRootMissing: {
    ja: 'Anytime Markdown: anytimeMarkdown.docsRoot が未設定です。設定後に再実行してください。',
    en: 'Anytime Markdown: Set anytimeMarkdown.docsRoot and run the command again.',
  },
  docIndexFailed: {
    ja: 'Anytime Markdown: フォルダ索引を再生成できませんでした（別の生成を実行中か、生成に失敗）。ログ（出力: Anytime Markdown）を確認してください。',
    en: 'Anytime Markdown: Could not regenerate folder indexes. Another run may be in progress, or regeneration may have failed. Check the Anytime Markdown output log.',
  },
  docIndexDone: {
    ja: 'Anytime Markdown: フォルダ索引を再生成しました（更新 {0} 件 / 変更なし {1} 件 / 手書きのため据え置き {2} 件）。',
    en: 'Anytime Markdown: Folder indexes regenerated ({0} updated / {1} unchanged / {2} handwritten indexes skipped).',
  },
  commitLoadFailed: {
    ja: 'コミットの内容を読み込めませんでした。',
    en: 'Failed to load commit content.',
  },
  cursorPosition: {
    ja: '行 {0}、列 {1}',
    en: 'Ln {0}, Col {1}',
  },
  charCount: {
    ja: '{0} 文字',
    en: '{0} chars',
  },
  lineCount: {
    ja: '{0} 行',
    en: '{0} lines',
  },
  skillsUntrusted: {
    ja: 'Anytime Markdown: ワークスペースが信頼されていないためスキルを配置できません。',
    en: 'Anytime Markdown: Cannot install skills in an untrusted workspace.',
  },
  skillsNoWorkspace: {
    ja: 'Anytime Markdown: スキルを再配置するにはワークスペースを開いてください。',
    en: 'Anytime Markdown: Open a workspace to reinstall skills.',
  },
  skillsFailed: {
    ja: 'Anytime Markdown: スキルを再配置できませんでした。ログ（出力: Anytime Markdown）を確認してください。',
    en: 'Anytime Markdown: Could not reinstall skills. Check the Anytime Markdown output log.',
  },
  skillsInstalled: {
    ja: 'Anytime Markdown: スキルを再配置しました（.claude/skills/）。',
    en: 'Anytime Markdown: Skills reinstalled (.claude/skills/).',
  },
  externalChange: {
    ja: '{0} が外部で変更されました',
    en: '{0} was changed externally',
  },
  reload: {
    ja: '再読込',
    en: 'Reload',
  },
  overwrite: {
    ja: '上書き',
    en: 'Overwrite',
  },
  compareNoDestination: {
    ja: '比較の右側には保存先がないため、保存されません',
    en: 'The right side of the comparison has no destination and will not be saved',
  },
  linkedMdUndecodable: {
    ja: '{0} として読むと文字が失われるため、ここでは編集できません。VS Code の files.encoding に正しい文字コードを設定してください。',
    en: 'Cannot be edited here because reading it as {0} loses characters. Set files.encoding in VS Code to the correct encoding.',
  },
  compareSaveFailed: {
    ja: '比較ファイルの保存エラー: {0}',
    en: 'Error saving compare file: {0}',
  },
  conflictOnClose: {
    ja: '{0}: 閉じる前の編集は外部の変更と競合したため保存しませんでした',
    en: '{0}: Edits made before closing were not saved because they conflicted with external changes',
  },
  saveConflict: {
    ja: '{0} はエディタの編集を保存する前に外部で変更されました',
    en: '{0} was changed externally before the editor changes could be saved',
  },
  applyEditFailed: {
    ja: '文書に編集を適用できませんでした。',
    en: 'Failed to apply edit to the document.',
  },
  saveChangesFailed: {
    ja: '変更の保存エラー: {0}',
    en: 'Error saving changes: {0}',
  },
  formattingPending: {
    ja: '{0}: エディタの整形による差分は、次に編集した時に保存されます',
    en: '{0}: Formatting changes will be saved the next time you edit',
  },
  invalidFilename: {
    ja: '無効なファイル名です',
    en: 'Invalid filename',
  },
  invalidImageData: {
    ja: '無効な画像データ URL です。Base64 形式の画像を指定してください',
    en: 'Invalid image data URL: expected a base64 image',
  },
  pathTraversal: {
    ja: 'パストラバーサルを検出しました',
    en: 'Path traversal detected',
  },
  imageSaveFailed: {
    ja: '画像の保存に失敗しました: {0}',
    en: 'Image save failed: {0}',
  },
  imageDownloadFailed: {
    ja: '画像のダウンロードに失敗しました: {0}',
    en: 'Image download failed: {0}',
  },
  imageOverwriteFailed: {
    ja: '画像の上書きに失敗しました: {0}',
    en: 'Image overwrite failed: {0}',
  },
  invalidFilePath: {
    ja: '無効なファイルパスです: {0}',
    en: 'Invalid file path: {0}',
  },
  cannotOpenFile: {
    ja: 'ファイルを開けません: {0}',
    en: 'Cannot open file: {0}',
  },
  fileSaveFailed: {
    ja: 'ファイルの保存エラー: {0}',
    en: 'Error saving file: {0}',
  },
  webImportCreateFailed: {
    ja: 'Web インポート: 文書の作成に失敗しました: {0}',
    en: 'Web import: failed to create document: {0}',
  },
  noteGraphConflict: {
    ja: 'ノート網: 先に {0} の編集の競合を解消してください',
    en: 'Note Graph: resolve the edit conflict in {0} first',
  },
  noteGraphLinkFailed: {
    ja: 'ノート網: {0} のリンク作成に失敗しました',
    en: 'Note Graph: failed to link {0}',
  },
  defaultEditorSet: {
    ja: 'Anytime Markdown: Markdown（*.md / *.markdown）の既定のエディタにしました。戻すには、設定 workbench.editorAssociations から該当の行を消してください。',
    en: 'Anytime Markdown: Set as the default editor for Markdown (*.md / *.markdown). To revert, remove the entries from the workbench.editorAssociations setting.',
  },
  defaultEditorReplaced: {
    ja: 'Anytime Markdown: Markdown（*.md / *.markdown）の既定のエディタにしました。これまでの関連付けは {0} でした。戻すには、設定 workbench.editorAssociations をこの値に書き戻してください。',
    en: 'Anytime Markdown: Set as the default editor for Markdown (*.md / *.markdown). The previous associations were {0}. To revert, restore these values in the workbench.editorAssociations setting.',
  },
  defaultEditorAlready: {
    ja: 'Anytime Markdown: すでに Markdown の既定のエディタです。',
    en: 'Anytime Markdown: Already the default editor for Markdown.',
  },
  defaultEditorUnsupported: {
    ja: 'Anytime Markdown: 設定 workbench.editorAssociations が想定外の形のため、書き換えませんでした。設定を開いて "*.md": "anytimeMarkdown" を足してください。',
    en: 'Anytime Markdown: The workbench.editorAssociations setting has an unexpected shape and was left unchanged. Open the settings and add "*.md": "anytimeMarkdown".',
  },
  defaultEditorFailed: {
    ja: 'Anytime Markdown: 既定のエディタを設定できませんでした: {0}',
    en: 'Anytime Markdown: Could not set the default editor: {0}',
  },
  openSettings: {
    ja: '設定を開く',
    en: 'Open Settings',
  },
} satisfies Record<string, Record<'ja' | 'en', string>>;

export type HostTextKey = keyof typeof HOST_TEXT;

export function hostText(locale: 'ja' | 'en', key: HostTextKey, ...args: Array<string | number>): string {
  return HOST_TEXT[key][locale].replace(/\{(\d+)\}/g, (placeholder: string, index: string) =>
    String(args[Number(index)] ?? placeholder),
  );
}
