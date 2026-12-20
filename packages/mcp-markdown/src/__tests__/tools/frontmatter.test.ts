import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { getFrontmatter, updateFrontmatter } from '../../tools/frontmatter';

const DOC = `---
title: Sample
status: draft
related:
  - to: spec/x.md
    type: depends-on
---

# Body heading

body text that must not change
`;

describe('frontmatter tools', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-fm-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true });
  });

  it('getFrontmatter returns data only (no body)', async () => {
    await fs.writeFile(path.join(tmpDir, 'a.md'), DOC);
    const data = await getFrontmatter({ path: 'a.md' }, tmpDir);
    expect(data.title).toBe('Sample');
    expect(data.status).toBe('draft');
    expect(data.related).toEqual([{ to: 'spec/x.md', type: 'depends-on' }]);
    expect(JSON.stringify(data)).not.toContain('body text');
  });

  it('updateFrontmatter merges set keys and preserves body', async () => {
    await fs.writeFile(path.join(tmpDir, 'a.md'), DOC);
    await updateFrontmatter({ path: 'a.md', set: { status: 'published', tags: ['x', 'y'] } }, tmpDir);
    const content = await fs.readFile(path.join(tmpDir, 'a.md'), 'utf-8');
    const data = await getFrontmatter({ path: 'a.md' }, tmpDir);
    expect(data.status).toBe('published');
    expect(data.tags).toEqual(['x', 'y']);
    expect(data.title).toBe('Sample'); // untouched key preserved
    expect(content).toContain('body text that must not change');
  });

  it('updateFrontmatter removes keys via removeKeys', async () => {
    await fs.writeFile(path.join(tmpDir, 'a.md'), DOC);
    await updateFrontmatter({ path: 'a.md', removeKeys: ['status'] }, tmpDir);
    const data = await getFrontmatter({ path: 'a.md' }, tmpDir);
    expect(data.status).toBeUndefined();
    expect(data.title).toBe('Sample');
  });

  it('updateFrontmatter adds frontmatter when absent', async () => {
    await fs.writeFile(path.join(tmpDir, 'plain.md'), '# Just a body\n\nno frontmatter here\n');
    const summary = await updateFrontmatter({ path: 'plain.md', set: { title: 'Added' } }, tmpDir);
    expect(summary).toMatchObject({ createdFrontmatter: true, preservedFormatting: false });
    const content = await fs.readFile(path.join(tmpDir, 'plain.md'), 'utf-8');
    expect(content.startsWith('---')).toBe(true);
    const data = await getFrontmatter({ path: 'plain.md' }, tmpDir);
    expect(data.title).toBe('Added');
    expect(content).toContain('no frontmatter here');
  });

  it('preserves unquoted dates and comments when setting status', async () => {
    const content = '---\ndate: 2026-01-01\n# comment\nstatus: draft\n---\n\nBody\n';
    await fs.writeFile(path.join(tmpDir, 'a.md'), content);
    const summary = await updateFrontmatter({ path: 'a.md', set: { status: 'published' } }, tmpDir);
    expect(await fs.readFile(path.join(tmpDir, 'a.md'), 'utf-8'))
      .toBe(content.replace('status: draft', 'status: published'));
    expect(summary).toMatchObject({ preservedFormatting: true, createdFrontmatter: false });
  });

  it('falls back when replacing an anchor would change an untouched alias value', async () => {
    await fs.writeFile(path.join(tmpDir, 'a.md'), '---\nsource: &value old\ncopy: *value\n---\nBody\n');
    const summary = await updateFrontmatter({ path: 'a.md', set: { source: 'new' } }, tmpDir);
    expect(await getFrontmatter({ path: 'a.md' }, tmpDir)).toEqual({ source: 'new', copy: 'old' });
    expect(summary).toMatchObject({ preservedFormatting: false });
  });

  it('updateFrontmatter returns a summary of set/removed keys', async () => {
    await fs.writeFile(path.join(tmpDir, 'a.md'), DOC);
    const summary = await updateFrontmatter(
      { path: 'a.md', set: { status: 'published' }, removeKeys: ['title', 'nonexistent'] },
      tmpDir,
    );
    expect(summary.setKeys).toEqual(['status']);
    expect(summary.removedKeys).toEqual(['title']); // 実在したキーのみ報告
    expect(summary.createdFrontmatter).toBe(false);
  });

  it('updateFrontmatter reports createdFrontmatter when frontmatter was absent', async () => {
    await fs.writeFile(path.join(tmpDir, 'plain.md'), '# Just a body\n');
    const summary = await updateFrontmatter({ path: 'plain.md', set: { title: 'Added' } }, tmpDir);
    expect(summary.createdFrontmatter).toBe(true);
  });

  it('rejects paths outside root and bad extensions', async () => {
    await expect(getFrontmatter({ path: '../escape.md' }, tmpDir)).rejects.toThrow();
    await expect(getFrontmatter({ path: 'a.txt' }, tmpDir)).rejects.toThrow('File type not allowed');
  });

  it('---js の frontmatter を実行せず、ファイルも書き換えない', async () => {
    const content = '---js\n{ title: (globalThis.__executed = true, "x") }\n---\n本文\n';
    await fs.writeFile(path.join(tmpDir, 'a.md'), content);
    await expect(getFrontmatter({ path: 'a.md' }, tmpDir)).rejects.toThrow('JavaScript frontmatter is not allowed');
    await expect(updateFrontmatter({ path: 'a.md', set: { x: 1 } }, tmpDir)).rejects.toThrow();
    expect(await fs.readFile(path.join(tmpDir, 'a.md'), 'utf-8')).toBe(content);
    expect(globalThis).not.toHaveProperty('__executed');
  });

  it('本文が ---js で始まっていても実行せず、本文を保つ', async () => {
    const body = '---js\n{ title: (globalThis.__executed = true, "x") }\n---\n本文\n';
    await fs.writeFile(path.join(tmpDir, 'a.md'), '---\ntitle: A\n---\n' + body);
    await updateFrontmatter({ path: 'a.md', set: { x: 1 } }, tmpDir);
    expect(await fs.readFile(path.join(tmpDir, 'a.md'), 'utf-8')).toBe('---\ntitle: A\nx: 1\n---\n' + body);
    expect(globalThis).not.toHaveProperty('__executed');
  });

  it('壊れた YAML への再試行も失敗し、frontmatter を二重にしない', async () => {
    const content = '---\na: [\n---\n本文\n';
    await fs.writeFile(path.join(tmpDir, 'a.md'), content);
    for (let i = 0; i < 2; i++) {
      await expect(updateFrontmatter({ path: 'a.md', set: { x: 1 } }, tmpDir)).rejects.toThrow();
    }
    expect(await fs.readFile(path.join(tmpDir, 'a.md'), 'utf-8')).toBe(content);
  });
});

import { parseAgentEditLedger, resolveAgentEditLedgerPath } from '../../utils/agentEditLedger';

describe('updateFrontmatter agent edit ledger', () => {
  it('records one entry on success and none after lock rejection', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fm-ledger-'));
    try {
      await fs.writeFile(path.join(dir, 'a.md'), DOC);
      await updateFrontmatter({ path: './a.md', set: { status: 'published' } }, dir);
      expect((await getFrontmatter({ path: 'a.md' }, dir)).status).toBe('published');
      const ledger = await fs.readFile(resolveAgentEditLedgerPath(dir), 'utf8');
      expect(parseAgentEditLedger(ledger)).toEqual([{ at: expect.any(String), path: './a.md', tool: 'update_frontmatter', heading: null }]);
      await expect(updateFrontmatter({ path: 'a.md', removeKeys: ['lockedSections'] }, dir)).rejects.toThrow(/[Ss]ection lock/);
      expect(await fs.readFile(resolveAgentEditLedgerPath(dir), 'utf8')).toBe(ledger);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
});
