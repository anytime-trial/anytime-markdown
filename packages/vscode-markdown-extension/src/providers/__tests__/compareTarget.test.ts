import { CompareTarget, CompareTargets } from '../compareTarget';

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

// レビュー指摘: 比較先を全パネルで 1 つ共有すると、別タブの比較開始や、比較していないタブを
// 閉じた時に、比較中のタブの保存先が書き換わる・消える
describe('CompareTargets', () => {
  it('keeps a separate compare target for each document', () => {
    const targets = new CompareTargets<string>();
    targets.for('file:///a.md').startWithFile('file:///x.md');
    targets.for('file:///b.md').startWithFile('file:///y.md');
    expect(targets.for('file:///a.md').getSaveDestination()).toBe('file:///x.md');
    expect(targets.for('file:///b.md').getSaveDestination()).toBe('file:///y.md');
  });

  it('forgets only the closed document when it is removed', () => {
    const targets = new CompareTargets<string>();
    targets.for('file:///a.md').startWithFile('file:///x.md');
    targets.for('file:///b.md');
    targets.remove('file:///b.md');
    expect(targets.for('file:///a.md').getSaveDestination()).toBe('file:///x.md');
  });

  it('starts a removed document again with no compare target', () => {
    const targets = new CompareTargets<string>();
    targets.for('file:///a.md').startWithFile('file:///x.md');
    targets.remove('file:///a.md');
    expect(targets.for('file:///a.md').getSaveDestination()).toBeNull();
  });
});
