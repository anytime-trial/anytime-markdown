export function shouldFollowActiveEditor(
	state: { isExternalMode: boolean; currentFsPath: string | null },
	editor: { scheme: string; fsPath: string } | null,
): boolean {
	if (!state.isExternalMode) return true;
	return editor !== null && editor.scheme === 'file' && editor.fsPath !== state.currentFsPath;
}
