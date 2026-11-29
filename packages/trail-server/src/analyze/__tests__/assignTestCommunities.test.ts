import { assignTestCommunities } from '../assignTestCommunities';
const production = { a: 0, b: 1, c: 1 };
const edges = (targets: string[]) => targets.map(target => ({ source: 'test', target }));
it('assigns the most frequent production target community', () => {
  expect(assignTestCommunities(['test'], edges(['a', 'b', 'c']), production)).toEqual({ communities: { test: 1 }, labels: {} });
});
it('breaks ties with the smaller community number', () => {
  expect(assignTestCommunities(['test'], edges(['b', 'a']), production).communities.test).toBe(0);
});
it('assigns isolated and test-only imports to max + 1 with tests label', () => {
  expect(assignTestCommunities(['test', 'isolated'], edges(['isolated']), production)).toEqual({ communities: { test: 2, isolated: 2 }, labels: { 2: 'tests' } });
});
it('uses zero when there are no production nodes', () => {
  expect(assignTestCommunities(['test'], [], {})).toEqual({ communities: { test: 0 }, labels: { 0: 'tests' } });
});
