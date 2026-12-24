import * as fs from 'node:fs';
import * as path from 'node:path';

it('hides all 14 tree commands from the command palette', () => {
	const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
	const commands = [
		'specDocsDelete', 'specDocsRename', 'specDocsRemoveRoot', 'specDocsCopyPath', 'specDocsCopyFileName',
		'specDocsCut', 'specDocsCopy', 'specDocsPaste', 'stageFile', 'unstageFile', 'discardChanges',
		'specDocsOpenFile', 'changesOpenFile', 'compareWithCommit',
	];
	expect(manifest.contributes.menus.commandPalette ?? []).toEqual(expect.arrayContaining(
		commands.map(command => ({ command: `anytime-history.${command}`, when: 'false' })),
	));
});
