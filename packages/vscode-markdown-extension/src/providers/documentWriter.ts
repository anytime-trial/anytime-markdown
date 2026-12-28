/** 書き込みに使う文書の面。VS Code の TextDocument が満たす。 */
export interface WritableDocument {
  readonly isDirty: boolean;
  save(): PromiseLike<boolean>;
}

export interface DocumentPorts<D extends WritableDocument> {
  /** 編集する文書を返す。開いていなければ画面に出さずに開く。 */
  open(filePath: string): PromiseLike<D>;
  /** 全文を置き換える。拒否されたら false を返す。 */
  replaceAll(document: D, content: string): PromiseLike<boolean>;
}

/** 文書の全文を置き換える。拒否されたら投げる（保存はしない）。 */
export async function applyText<D extends WritableDocument>(
  document: D,
  content: string,
  ports: Pick<DocumentPorts<D>, 'replaceAll'>,
): Promise<void> {
  if (!(await ports.replaceAll(document, content))) throw new Error('apply-edit-failed');
}

/** 文書を保存する。変更の無い文書も false を返すので、変更が残っているときだけ失敗とする。 */
export async function saveDocument(document: WritableDocument): Promise<void> {
  const saved = await document.save();
  if (!saved && document.isDirty) throw new Error('document-save-failed');
}

/**
 * ファイルの全文を、文書を通して書き換えて保存する。
 * ファイルへ直接書かないのは、元の文字コードと改行コードを VS Code に保たせるため。
 */
export async function writeThroughDocument<D extends WritableDocument>(
  filePath: string,
  content: string,
  ports: DocumentPorts<D>,
  save: (document: D) => Promise<void> = saveDocument,
): Promise<void> {
  const document = await ports.open(filePath);
  await applyText(document, content, ports);
  await save(document);
}
