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
      '/repo/.tickets/a.md', '/repo/node_modules/a.md', '/repo/scratchpad/a.md', 'C:\\repo\\CHANGELOG.md',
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

describe('doc-check Bash edits', () => {
  const bash = (command: unknown) => assistant({ type: 'tool_use', name: 'Bash', input: { command } });

  it.each([
    ['sed -i', "sed -i 's/a/b/' docs/a.md", ['docs/a.md']],
    ['sed -i with a suffix, combined flags and several files', "sed -Ei.bak -e 's#a#b.md#' a.md b.md", ['a.md', 'b.md']],
    ['sed --in-place', "sed --in-place 's/a/b/' a.md", ['a.md']],
    ['redirection', 'echo x > a.md && echo y >>b.md', ['a.md', 'b.md']],
    ['a quoted path with a space', 'echo x > "my doc.md"', ['my doc.md']],
    ['tee', 'echo x | tee -a a.md b.md >/dev/null', ['a.md', 'b.md']],
    ['a heredoc', "cat > a.md <<'EOF'\nrun: echo x > inner.md\nEOF\necho y > b.md", ['a.md', 'b.md']],
    ['a command after cd', "cd docs\nsed -i 's/a/b/' a.md", ['docs/a.md']],
    ['an absolute path after cd', 'cd docs && echo x > /repo/a.md', ['/repo/a.md']],
    ['a path held in a variable', "D=/docs; T=$D/sub\nsed -i 's/a/b/' ${T}/a.md", ['/docs/sub/a.md']],
    ['a path held in an exported variable', 'export D=/docs; echo x > $D/a.md', ['/docs/a.md']],
    ['a variable set by a command substitution, kept as written', 'D=$(git rev-parse --show-toplevel); echo x > $D/a.md', ['$D/a.md']],
    ['&>', 'cmd &> a.md', ['a.md']],
    ['a command after a here-string', 'cat <<< x; echo y > a.md', ['a.md']],
    ['a command after a tab-indented heredoc', 'cat <<-EOF\n\tx\n\tEOF\necho y > a.md', ['a.md']],
    ['a command after an arithmetic shift', 'echo $((1<<2))\n(( n = 1 << k ))\necho x > a.md', ['a.md']],
    ['a subshell, without leaking its cd', '(cd docs && echo x > a.md); echo y > b.md', ['b.md', 'docs/a.md']],
    ['cd with an option', 'cd -P docs; echo x > a.md', ['docs/a.md']],
    ['a command after cd -', 'cd /x/scratchpad && ls; cd -; echo x > a.md', ['a.md']],
    ['a command substitution', 'x=$(echo y | tee a.md)', ['a.md']],
    ['a full path to sed', '/usr/bin/sed -i s/a/b/ a.md', ['a.md']],
    ['a prefixed command', 'if true; then sudo tee a.md; fi; find . -exec sed -i s/a/b/ b.md \\;', ['a.md', 'b.md']],
    ['an unknown variable, kept as written', "sed -i 's/a/b/' $D/a.md", ['$D/a.md']],
  ])('collects documents written by %s', (_name, command, expected) => {
    expect([...check.collectChangedDocs([bash(command)])].sort()).toEqual(expected);
  });

  it.each([
    ['reads', "cat a.md; sed -n '1,5p' b.md; grep x c.md"],
    ['an input redirection', 'wc -l < a.md'],
    ['quoted text', 'git commit -m "docs: a > b.md"'],
    ['comments', 'ls # echo x > a.md'],
    ['other file types', 'echo x > a.txt'],
    ['excluded paths', 'echo x > /repo/scratchpad/a.md'],
    ['excluded paths behind a variable', 'S=/tmp/x/scratchpad; echo x > $S/a.md'],
    ['excluded paths behind cd', 'cd /home/u/.claude/projects/p/memory && echo x >> MEMORY.md'],
    ['excluded relative paths', 'echo x > CHANGELOG.md; echo x > node_modules/p/a.md; echo x > .tickets/1.md; echo x > scratchpad/a.md'],
    ['sed and tee as plain arguments', 'grep -n tee a.md; man tee b.md; echo sed -i c.md'],
    ['a sed script that names a document', "sed -i '1i see README.md' src/a.ts; sed -i -e '1i see README.md' src/a.ts"],
    ['escaped operators', 'echo \\> a.md; echo "a \\" > b.md"'],
    ['a heredoc inside a quoted substitution', "git commit -m \"$(cat <<'EOF'\n5\" > y.md\nEOF\n)\""],
    ['unterminated input', 'echo "$(cat <<EOF\n > a.md'],
    ['a missing command', undefined],
  ])('ignores %s', (_name, command) => {
    expect(check.collectChangedDocs([bash(command)])).toEqual([]);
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

describe('doc-check command line', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const script = path.resolve(__dirname, '../../../skills/anytime-doc-authoring/scripts/doc-check.cjs');
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-check-cli-'));
    const rules = path.join(dir, check.RULES_REL_PATH);
    fs.mkdirSync(path.dirname(rules), { recursive: true });
    fs.writeFileSync(rules, '');
    fs.writeFileSync(path.join(dir, 't.jsonl'), [user('go'), assistant(tool('Edit', '/x/a.md'))].join('\n'));
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const run = (stdin: string) => spawnSync(process.execPath, [script], {
    input: stdin, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  });

  it('prints a block decision for an edited document', () => {
    const result = run(JSON.stringify({ transcript_path: path.join(dir, 't.jsonl'), cwd: dir }));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).decision).toBe('block');
  });

  it('prints nothing and exits 0 for invalid input or an active Stop hook', () => {
    for (const stdin of ['{broken', JSON.stringify({ transcript_path: path.join(dir, 't.jsonl'), stop_hook_active: true })]) {
      const result = run(stdin);
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('');
    }
  });
});
