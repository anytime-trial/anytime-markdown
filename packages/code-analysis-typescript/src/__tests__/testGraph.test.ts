import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ignore from 'ignore';
import { analyzeWithProgram } from '../analyze';

it('collects a separate test graph only when requested, honoring excludes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-graph-'));
  try {
    fs.mkdirSync(path.join(dir, '__tests__'));
    fs.writeFileSync(path.join(dir, 'foo.ts'), 'export const foo = 1;');
    fs.writeFileSync(path.join(dir, '__tests__/helper.ts'), "import { foo } from '../foo'; export const value = foo;");
    const tsconfigPath = path.join(dir, 'tsconfig.json');
    fs.writeFileSync(tsconfigPath, JSON.stringify({ include: ['**/*.ts'] }));
    const baseline = analyzeWithProgram({ tsconfigPath });
    const result = analyzeWithProgram({ tsconfigPath, collectTestGraph: true });
    expect(baseline.testGraph).toBeUndefined();
    expect(result.graph.nodes).toEqual(baseline.graph.nodes);
    expect(result.graph.edges).toEqual(baseline.graph.edges);
    expect(result.graph.nodes.every(n => !n.filePath.includes('__tests__'))).toBe(true);
    expect(result.testGraph?.nodes.some(n => n.filePath === '__tests__/helper.ts')).toBe(true);
    expect(result.testGraph?.edges).toContainEqual(expect.objectContaining({ source: 'file::__tests__/helper.ts', target: 'file::foo.ts', type: 'import' }));
    expect(result.testGraph?.metadata).toEqual({ ...result.graph.metadata, fileCount: 1 });
    const excluded = analyzeWithProgram({ tsconfigPath, collectTestGraph: true, exclude: ignore().add('__tests__/') });
    expect(excluded.testGraph?.nodes).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
