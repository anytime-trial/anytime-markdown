import ignore from 'ignore';
import { isTestDirectoryExcluded } from '../isTestDirectoryExcluded';
it('does not report a directory exclusion for *.test.ts', () => {
  expect(isTestDirectoryExcluded(ignore().add('*.test.ts'))).toBe(false);
});
it('reports an excluded __tests__/ directory', () => {
  expect(isTestDirectoryExcluded(ignore().add('__tests__/'))).toBe(true);
});
