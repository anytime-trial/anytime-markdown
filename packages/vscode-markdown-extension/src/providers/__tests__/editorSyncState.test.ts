import { EditorSyncState } from '../editorSyncState';

/** webview へ初回の本文を送った直後の状態を作る。 */
function synced(docText: string): { state: EditorSyncState; revision: number } {
  const state = new EditorSyncState();
  const revision = state.markSentToWebview(docText);
  return { state, revision };
}

describe('EditorSyncState', () => {
  describe('receiveWebviewContent', () => {
    it('schedules a user edit made on the latest revision', () => {
      const { state, revision } = synced('a\n');
      expect(state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n'))
        .toEqual({ kind: 'schedule' });
      expect(state.hasPending()).toBe(true);
    });

    // 指摘 9: 開いて 3 秒以内の最初の編集が、正規化と見なされて捨てられていた
    it('schedules the first user edit right after opening', () => {
      const { state, revision } = synced('a\n');
      expect(state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n').kind)
        .toBe('schedule');
    });

    it('treats a change without a user operation as normalization and does not schedule it', () => {
      const { state, revision } = synced('a\n');
      expect(state.receiveWebviewContent({ content: 'a  \n', baseRevision: revision, userEdit: false }, 'a\n'))
        .toEqual({ kind: 'normalization', first: true });
      expect(state.receiveWebviewContent({ content: 'a   \n', baseRevision: revision, userEdit: false }, 'a\n'))
        .toEqual({ kind: 'normalization', first: false });
      expect(state.hasPending()).toBe(false);
    });

    // 指摘 7: 外部変更の反映より前に webview で作られた変更が、反映後に届いて上書きしていた
    it('drops content built on an older revision', () => {
      const { state, revision } = synced('a\n');
      state.markSentToWebview('external\n');
      expect(state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'external\n'))
        .toEqual({ kind: 'stale' });
      expect(state.hasPending()).toBe(false);
    });

    it('ignores content equal to the document regardless of line endings', () => {
      const { state, revision } = synced('a\r\nb\r\n');
      expect(state.receiveWebviewContent({ content: 'a\nb\n', baseRevision: revision, userEdit: true }, 'a\r\nb\r\n'))
        .toEqual({ kind: 'unchanged' });
    });

    it('replaces an earlier pending edit with the newer one', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      state.receiveWebviewContent({ content: 'abc\n', baseRevision: revision, userEdit: true }, 'a\n');
      expect(state.takeApply('a\n')).toEqual({ kind: 'apply', content: 'abc\n' });
    });
  });

  describe('takeApply', () => {
    it('applies the pending edit when the document is unchanged since the last sync', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      expect(state.takeApply('a\n')).toEqual({ kind: 'apply', content: 'ab\n' });
      expect(state.hasPending()).toBe(false);
    });

    it('returns noop when nothing is pending', () => {
      const { state } = synced('a\n');
      expect(state.takeApply('a\n')).toEqual({ kind: 'noop' });
    });

    // 指摘 7: 反映待ちのタイマーが、待っている間に入った外部変更を古い全文で上書きしていた
    it('reports a conflict instead of overwriting a document changed outside since the last sync', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      expect(state.takeApply('external\n')).toEqual({ kind: 'conflict', content: 'ab\n' });
    });

    it('does not treat a line ending conversion by VS Code as a conflict', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      expect(state.takeApply('a\r\n').kind).toBe('apply');
    });

    it('applies over the external change once the user chose to overwrite', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      const conflict = state.takeApply('external\n');
      expect(conflict.kind).toBe('conflict');
      state.acceptDocument('external\n');
      state.requeue('ab\n');
      expect(state.takeApply('external\n')).toEqual({ kind: 'apply', content: 'ab\n' });
    });

    it('keeps a pending edit made on content read from disk while the document stays dirty', () => {
      // 文書が未保存のままディスクだけ変わった時は、ディスクの内容を webview へ送り、文書は元のまま
      const state = new EditorSyncState();
      state.markSentToWebview('dirty\n');
      const revision = state.markSentToWebview('dirty\n');
      state.receiveWebviewContent({ content: 'disk edited\n', baseRevision: revision, userEdit: true }, 'dirty\n');
      expect(state.takeApply('dirty\n').kind).toBe('apply');
    });
  });

  describe('classifyDocumentChange', () => {
    // 指摘 6: 自分の保存から 2 秒以内の外部変更が画面に届かなかった
    it('classifies a change right after our own apply as external when the text differs from what we wrote', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      state.takeApply('a\n');
      expect(state.classifyDocumentChange('ab\n')).toBe('synced');
      state.markApplied('ab\n');
      expect(state.classifyDocumentChange('ab\nexternal\n')).toBe('external');
    });

    it('classifies our own write as synced even after VS Code converts line endings', () => {
      const { state, revision } = synced('a\r\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\r\n');
      state.takeApply('a\r\n');
      expect(state.classifyDocumentChange('ab\r\n')).toBe('synced');
    });

    it('classifies a differing change as external when nothing of ours is in flight', () => {
      const { state } = synced('a\n');
      expect(state.classifyDocumentChange('b\n')).toBe('external');
    });

    it('classifies the reload of content already sent from disk as synced and moves the sync point', () => {
      // ディスクの内容を先に webview へ送り、その後 VS Code が文書を同じ内容へ読み直す順序
      const state = new EditorSyncState();
      const revision = state.markSentToWebview('old\n', 'disk\n');
      expect(state.classifyDocumentChange('disk\n')).toBe('synced');
      state.receiveWebviewContent({ content: 'disk edited\n', baseRevision: revision, userEdit: true }, 'disk\n');
      expect(state.takeApply('disk\n').kind).toBe('apply');
    });

    it('classifies a change that leaves the synced text as it is as synced', () => {
      // applyEdit の解決後に変更通知が届く順序でも、webview へ送り直さない
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      state.takeApply('a\n');
      state.markApplied('ab\n');
      expect(state.classifyDocumentChange('ab\n')).toBe('synced');
    });

    it('records the applied text as the new sync point', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      state.takeApply('a\n');
      state.markApplied('ab\n');
      state.receiveWebviewContent({ content: 'abc\n', baseRevision: revision, userEdit: true }, 'ab\n');
      expect(state.takeApply('ab\n').kind).toBe('apply');
    });

    it('stops expecting our write when the apply failed', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      state.takeApply('a\n');
      state.markApplyFailed();
      expect(state.classifyDocumentChange('ab\n')).toBe('external');
    });
  });

  describe('isOwnSave', () => {
    // レビュー指摘: 自分の保存のウォッチャー通知が、次の編集の反映後に遅れて届くと外部変更と取り違えていた
    it('recognises disk content written by one of our recent saves', () => {
      const state = new EditorSyncState();
      state.markSaved('n\n');
      state.markSaved('n+1\n');
      expect(state.isOwnSave('n\n')).toBe(true);
      expect(state.isOwnSave('n+1\r\n')).toBe(true);
      expect(state.isOwnSave('external\n')).toBe(false);
    });

    it('keeps only a bounded number of saves', () => {
      const state = new EditorSyncState();
      for (let i = 0; i < 20; i++) { state.markSaved(`v${i}\n`); }
      expect(state.isOwnSave('v0\n')).toBe(false);
      expect(state.isOwnSave('v19\n')).toBe(true);
    });
  });

  describe('takePendingContent', () => {
    it('hands over the pending edit so that an external change can be resolved without losing it', () => {
      const { state, revision } = synced('a\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a\n');
      expect(state.takePendingContent()).toBe('ab\n');
      expect(state.hasPending()).toBe(false);
      expect(state.takePendingContent()).toBeNull();
    });
  });

  // 保存時の整形（formatOnSave など）が外部変更として扱われ、入力中の本文の置き換えと競合の確認が起きていた
  describe('changes made while saving', () => {
    it('does not treat a change made during a save as an external change', () => {
      const { state } = synced('a\n');
      state.beginSave();
      expect(state.classifyDocumentChange('a formatted\n')).toBe('synced');
    });

    it('reports the reformatted document when the save ends', () => {
      const { state } = synced('a\n');
      state.beginSave();
      state.classifyDocumentChange('a formatted\n');
      expect(state.endSave('a formatted\n')).toBe('reformatted');
    });

    it('reports nothing when the save did not change the document', () => {
      const { state } = synced('a\n');
      state.beginSave();
      expect(state.endSave('a\n')).toBe('unchanged');
    });

    it('reports nothing when the save ends twice', () => {
      const { state } = synced('a\n');
      state.beginSave();
      state.classifyDocumentChange('a formatted\n');
      state.endSave('a formatted\n');
      expect(state.endSave('a formatted\n')).toBe('unchanged');
    });

    it('applies an edit typed during the save over the reformatted document without a conflict', () => {
      const { state, revision } = synced('a\n');
      state.beginSave();
      state.classifyDocumentChange('a formatted\n');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a formatted\n');
      expect(state.endSave('a formatted\n')).toBe('unchanged');
      expect(state.takeApply('a formatted\n')).toEqual({ kind: 'apply', content: 'ab\n' });
    });

    // 整形後の文書を webview へ送り直さない場合（自動再読込オフ）も、次の編集を競合にしない
    it('applies the next edit over the reformatted document even when it was not sent back', () => {
      const { state, revision } = synced('a\n');
      state.beginSave();
      state.classifyDocumentChange('a formatted\n');
      expect(state.endSave('a formatted\n')).toBe('reformatted');
      state.receiveWebviewContent({ content: 'ab\n', baseRevision: revision, userEdit: true }, 'a formatted\n');
      expect(state.takeApply('a formatted\n')).toEqual({ kind: 'apply', content: 'ab\n' });
    });

    it('does not take an undo during a save for formatting', () => {
      const { state } = synced('a\n');
      state.beginSave();
      expect(state.classifyDocumentChange('undone\n', true)).toBe('external');
      expect(state.endSave('undone\n')).toBe('unchanged');
    });

    it('treats a change after the save as an external change again', () => {
      const { state } = synced('a\n');
      state.beginSave();
      state.endSave('a\n');
      expect(state.classifyDocumentChange('external\n')).toBe('external');
    });
  });
});
