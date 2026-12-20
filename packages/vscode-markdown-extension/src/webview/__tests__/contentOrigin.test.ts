import { createContentOrigin, USER_ACTION_EVENTS } from '../contentOrigin';

describe('createContentOrigin', () => {
  it('stamps a change without a user operation as not a user edit', () => {
    const origin = createContentOrigin();
    origin.onHostContent(3);
    expect(origin.stamp()).toEqual({ baseRevision: 3, userEdit: false });
  });

  // 指摘 9: 開いた直後のユーザーの編集を、時刻だけで正規化と見なしていた
  it('stamps a change after a user operation as a user edit', () => {
    const origin = createContentOrigin();
    origin.onHostContent(1);
    origin.onUserAction();
    expect(origin.stamp()).toEqual({ baseRevision: 1, userEdit: true });
  });

  it('forgets earlier operations when the host sends new content', () => {
    const origin = createContentOrigin();
    origin.onHostContent(1);
    origin.onUserAction();
    origin.onHostContent(2);
    expect(origin.stamp()).toEqual({ baseRevision: 2, userEdit: false });
  });

  it('ignores a revision that is not a number', () => {
    const origin = createContentOrigin();
    origin.onHostContent(4);
    origin.onHostContent(undefined);
    expect(origin.stamp().baseRevision).toBe(4);
  });

  it('watches keyboard, pointer, clipboard and drop operations', () => {
    expect([...USER_ACTION_EVENTS].sort()).toEqual(['cut', 'drop', 'keydown', 'paste', 'pointerdown']);
  });
});
