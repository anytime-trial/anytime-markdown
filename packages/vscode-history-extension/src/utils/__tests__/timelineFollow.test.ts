import { shouldFollowActiveEditor } from '../timelineFollow';

const file = { scheme: 'file', fsPath: '/repo/a.md' };
const virtual = { scheme: 'anytime-history-original', fsPath: '/repo/b.md' };

it.each([null, file, virtual])('follows %j outside external mode', editor => {
	expect(shouldFollowActiveEditor({ isExternalMode: false, currentFsPath: file.fsPath }, editor)).toBe(true);
});

it.each([null, file, virtual])('keeps external history for %j', editor => {
	expect(shouldFollowActiveEditor({ isExternalMode: true, currentFsPath: file.fsPath }, editor)).toBe(false);
});

it('follows a different file in external mode', () => {
	expect(shouldFollowActiveEditor({ isExternalMode: true, currentFsPath: file.fsPath }, {
		scheme: 'file', fsPath: '/repo/b.md',
	})).toBe(true);
});
