import { withoutTestNodes, type CodeGraph, type CodeGraphNode } from '../codeGraph';
import { DEFAULT_ANALYZE_EXCLUDE_CONTENT } from '../analyzeExclude/defaultContent';

const node = (id: string, isTest?: true): CodeGraphNode => ({ id, label: id, repo: 'repo', package: 'a', fileType: 'code', community: 0, communityLabel: 'a', x: 0, y: 0, size: 0, ...(isTest ? { isTest } : {}) });
const graph: CodeGraph = {
  generatedAt: 'today', repositories: [], communities: { 0: 'a' }, godNodes: ['test'],
  nodes: [node('test', true), node('a'), node('b')],
  edges: [['test', 'a'], ['a', 'test'], ['test', 'test'], ['a', 'b']].map(([source, target]) => ({ source, target, confidence: 'EXTRACTED', confidence_score: 1, crossRepo: false })),
};
describe('withoutTestNodes', () => {
  it('removes test nodes and incident edges while preserving other fields and input', () => {
    const before = JSON.stringify(graph);
    expect(withoutTestNodes(graph)).toEqual({ ...graph, nodes: graph.nodes.slice(1), edges: graph.edges.slice(3) });
    expect(JSON.stringify(graph)).toBe(before);
  });
  it('preserves legacy graphs without isTest', () => {
    const legacy = { ...graph, nodes: graph.nodes.slice(1), edges: graph.edges.slice(3) };
    expect(withoutTestNodes(legacy)).toEqual(legacy);
  });
});
it('default analyze-exclude allows __tests__ but keeps mocks and fixtures excluded', () => {
  const lines = DEFAULT_ANALYZE_EXCLUDE_CONTENT.split('\n');
  expect(lines).not.toContain('__tests__/');
  expect(lines).toEqual(expect.arrayContaining(['__mocks__/', 'fixtures/']));
});
