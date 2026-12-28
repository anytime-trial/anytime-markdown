import type { SheetAdapter, SheetSnapshot } from '@anytime-trial/spreadsheet-viewer';
import { parseCsv, serializeCsv } from '@anytime-trial/spreadsheet-viewer';
import { postEdit } from './vscodeApi';

const EMPTY: SheetSnapshot = { cells: [['']], alignments: [[null]], range: { rows: 1, cols: 1 } };

type SheetFormat = 'sheet' | 'csv' | 'tsv';

export function createVSCodeSheetAdapter(
  format: SheetFormat = 'sheet',
): SheetAdapter & { applySnapshot: (s: SheetSnapshot) => void; applyText: (text: string) => void } {
  let snapshot: SheetSnapshot = EMPTY;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  const sendEdit = (next: SheetSnapshot): void => {
    snapshot = next;
    notify();
    if (format === 'sheet') {
      postEdit({ snapshot: next });
    } else {
      const delimiter = format === 'csv' ? ',' : '\t';
      postEdit({ text: serializeCsv(next, { delimiter }) });
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setCell(row, col, value) {
      const cells = snapshot.cells.map((r, ri) =>
        ri === row ? r.map((c, ci) => (ci === col ? value : c)) : r,
      );
      sendEdit({ ...snapshot, cells });
    },
    replaceAll(next) { sendEdit(next); },
    applySnapshot(next) { snapshot = next; notify(); },
    applyText(text: string) {
      const delimiter = format === 'csv' ? (',' as const) : ('\t' as const);
      snapshot = parseCsv(text, { delimiter });
      notify();
    },
  };
}
