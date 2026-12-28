import { writeThroughDocument, type DocumentPorts, type WritableDocument } from '../documentWriter';

interface FakeDocument extends WritableDocument { text: string; isDirty: boolean }

function setup(over: { applied?: boolean; saved?: boolean } = {}) {
  const { applied = true, saved = true } = over;
  const written: string[] = [];
  const document: FakeDocument = {
    text: '元\r\n',
    isDirty: false,
    async save() {
      if (!saved) return false;
      written.push(document.text);
      document.isDirty = false;
      return true;
    },
  };
  const ports: DocumentPorts<FakeDocument> = {
    open: jest.fn(async () => document),
    replaceAll: jest.fn(async (target, content) => {
      if (!applied) return false;
      // VS Code は文書の改行コードに揃える
      target.text = content.replace(/\r?\n/g, '\r\n');
      target.isDirty = true;
      return true;
    }),
  };
  return { ports, written, document };
}

it('ファイルへ直接書かず、文書を開いて置き換え、保存する', async () => {
  const { ports, written } = setup();
  await writeThroughDocument('/a.md', '新\n', ports);
  expect(ports.open).toHaveBeenCalledWith('/a.md');
  expect(written).toEqual(['新\r\n']);
});

it('置き換えが拒否されたら、保存せず失敗にする', async () => {
  const { ports, written } = setup({ applied: false });
  await expect(writeThroughDocument('/a.md', '新\n', ports)).rejects.toThrow('apply-edit-failed');
  expect(written).toEqual([]);
});

it('保存できず変更が残ったら失敗にする', async () => {
  const { ports } = setup({ saved: false });
  await expect(writeThroughDocument('/a.md', '新\n', ports)).rejects.toThrow('document-save-failed');
});

it('変更の無い文書の保存が false を返しても失敗にしない', async () => {
  const { ports } = setup({ saved: false });
  ports.replaceAll = async () => true;
  await expect(writeThroughDocument('/a.md', '元\n', ports)).resolves.toBeUndefined();
});
