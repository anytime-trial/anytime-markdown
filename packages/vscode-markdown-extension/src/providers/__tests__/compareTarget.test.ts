import { CompareTarget } from '../compareTarget';

describe('CompareTarget', () => {
  it('returns the file chosen for comparison as the save destination', () => {
    const target = new CompareTarget<string>();
    target.startWithFile('file:///a.md');
    expect(target.getSaveDestination()).toBe('file:///a.md');
  });

  // 指摘 5: コミットとの比較中の保存が、以前に比較したファイルを上書きしていた
  it('has no save destination while comparing with content that is not a file', () => {
    const target = new CompareTarget<string>();
    target.startWithFile('file:///a.md');
    target.startWithContent('commit content');
    expect(target.getSaveDestination()).toBeNull();
  });

  it('hands the pending content over once', () => {
    const target = new CompareTarget<string>();
    target.startWithContent('commit content');
    expect(target.takePendingContent()).toBe('commit content');
    expect(target.takePendingContent()).toBeNull();
  });

  it('starting a file comparison discards content not yet handed over', () => {
    const target = new CompareTarget<string>();
    target.startWithContent('commit content');
    target.startWithFile('file:///a.md');
    expect(target.takePendingContent()).toBeNull();
  });

  it('clear removes both the destination and the pending content', () => {
    const target = new CompareTarget<string>();
    target.startWithFile('file:///a.md');
    target.clear();
    target.startWithContent('x');
    target.clear();
    expect(target.getSaveDestination()).toBeNull();
    expect(target.takePendingContent()).toBeNull();
  });
});
