import ignore from 'ignore';
import { applyFilter, isTestPath, extractTestGraph } from '../../index';
import type { TrailNode, TrailEdge } from '../../model/types';

const node = (filePath: string): TrailNode => ({ id: filePath, filePath, label: filePath, type: 'file', line: 1 });
const edge = (source: string, target: string): TrailEdge => ({ source, target, type: 'import' });

describe('FR-30 test graph', () => {
  it.each([['__tests__/helper.ts', true], ['src/foo.ts', false], ['foo.spec.tsx', true],
    ['src/__tests__/helper.ts', true], ['src/not__tests__/helper.ts', false]])('isTestPath(%s) = %s', (p, expected) => {
    expect(isTestPath(p as string)).toBe(expected);
  });
  it('filters helper files from production unless includeTests is true', () => {
    const nodes = [node('__tests__/helper.ts'), node('src/foo.ts')];
    expect(applyFilter(nodes, [], { exclude: ignore(), includeTests: false }).nodes).toEqual([nodes[1]]);
    expect(applyFilter(nodes, [], { exclude: ignore(), includeTests: true }).nodes).toEqual(nodes);
  });
  it('keeps test-to-production and test-to-test edges but not production-to-production', () => {
    const nodes = ['foo.test.ts', '__tests__/helper.ts', 'foo.ts', 'bar.ts'].map(node);
    const edges = [edge('foo.test.ts', 'foo.ts'), edge('foo.test.ts', '__tests__/helper.ts'), edge('foo.ts', 'bar.ts'), edge('foo.ts', 'foo.test.ts')];
    expect(extractTestGraph(nodes, edges, ignore())).toEqual({ nodes: nodes.slice(0, 2), edges: edges.slice(0, 2) });
  });
  it('excludes ignored tests, ignored production targets and external paths', () => {
    const nodes = ['foo.test.ts', '__tests__/helper.ts', 'foo.ts', '../outside.test.ts'].map(node);
    const edges = [edge('foo.test.ts', 'foo.ts'), edge('__tests__/helper.ts', 'foo.test.ts'), edge('foo.test.ts', 'missing')];
    expect(extractTestGraph(nodes, edges, ignore().add(['__tests__/', 'foo.ts']))).toEqual({ nodes: [nodes[0]], edges: [] });
  });
});
