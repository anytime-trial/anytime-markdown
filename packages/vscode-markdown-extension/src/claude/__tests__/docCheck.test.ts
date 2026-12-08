const check = require('../../../skills/anytime-doc-authoring/scripts/doc-check.cjs');

const tool = (name: string, file_path: string) => ({ type: 'tool_use', name, input: { file_path } });
const line = (entry: unknown) => JSON.stringify(entry);
const assistant = (...content: unknown[]) => line({ type: 'assistant', message: { content } });
const user = (content: unknown, isMeta = false) => line({ type: 'user', isMeta, message: { content } });

describe('doc-check target selection', () => {
  it('accepts Markdown paths and Windows separators, and excludes generated or private paths', () => {
    expect(check.isTargetDoc('docs\\chapter.MD')).toBe(true);
    expect(check.isTargetDoc('docs/chapter.txt')).toBe(false);
    expect(check.isTargetDoc('')).toBe(false);
    expect(check.isTargetDoc(null)).toBe(false);
    for (const path of [
      '/repo/.claude/projects/a/memory/note.md', '/repo/CHANGELOG.md',
      '/repo/.tickets/a.md', '/repo/node_modules/a.md', '/repo/scratchpad/a.md',
    ]) { expect(check.isTargetDoc(path)).toBe(false); }
  });

  it('stops at the latest real user utterance and ignores meta, tool results and sidechains', () => {
    const lines = [
      assistant(tool('Edit', 'old.md')),
      user('new request'),
      assistant(tool('Edit', 'first.md'), tool('Write', 'second.md')),
      user([{ type: 'tool_result', content: 'ok' }]),
      user('metadata', true),
      line({ type: 'assistant', isSidechain: true, message: { content: [tool('Edit', 'side.md')] } }),
      assistant(tool('MultiEdit', 'first.md'), tool('Read', 'ignored.md')),
      '{broken',
    ];
    expect(check.collectChangedDocs(lines)).toEqual(['second.md', 'first.md']);
  });

  it('treats a user text block as an utterance', () => {
    expect(check.collectChangedDocs([
      assistant(tool('Edit', 'before.md')),
      user([{ type: 'text', text: 'continue' }]),
      assistant(tool('Write', 'after.md')),
    ])).toEqual(['after.md']);
  });
});

describe('doc-check decision', () => {
  const transcript = assistant(tool('Edit', 'docs/a.md'));
  const deps = (projectDir?: string) => ({
    readFile: jest.fn(() => transcript),
    fileSize: jest.fn(() => 100),
    exists: jest.fn(() => true),
    projectDir,
  });
  const input = { cwd: '/workspace', transcript_path: '/transcript.jsonl' };

  it('skips an active Stop hook, oversized transcript and invalid path', () => {
    expect(check.decide({ ...input, stop_hook_active: true }, deps())).toBeNull();
    expect(check.decide({ cwd: '/workspace' }, deps())).toBeNull();
    const large = deps();
    large.fileSize.mockReturnValue(50 * 1024 * 1024 + 1);
    expect(check.decide(input, large)).toBeNull();
  });

  it('skips if the rules are absent or no documents changed', () => {
    const missing = deps();
    missing.exists.mockReturnValue(false);
    expect(check.decide(input, missing)).toBeNull();
    const empty = deps();
    empty.readFile.mockReturnValue(assistant(tool('Read', 'docs/a.md')));
    expect(check.decide(input, empty)).toBeNull();
  });

  it('blocks with the rule path and prefers projectDir, falling back to cwd', () => {
    const project = deps('/project');
    const result = JSON.parse(check.decide(input, project));
    expect(result.decision).toBe('block');
    expect(result.reason).toContain('docs/a.md');
    expect(result.reason).toContain(check.RULES_REL_PATH);
    expect(project.exists).toHaveBeenCalledWith(`/project/${check.RULES_REL_PATH}`);
    const fallback = deps();
    check.decide(input, fallback);
    expect(fallback.exists).toHaveBeenCalledWith(`/workspace/${check.RULES_REL_PATH}`);
  });
});
