import { PanelStateRegistry } from '../panelStateRegistry';

describe('PanelStateRegistry', () => {
  it('starts without an active panel and registers independent defaults', () => {
    const registry = new PanelStateRegistry<object>();
    const panel = {};
    const state = registry.register('file:///a.md', panel);
    expect(registry.active).toBeNull();
    expect(state).toEqual({
      uri: 'file:///a.md', panel, autoReload: true,
      editorMode: 'wysiwyg', compareModeActive: false,
    });
    registry.update('file:///a.md', { autoReload: false, editorMode: 'source', compareModeActive: true });
    expect(registry.register('file:///b.md', {})).toMatchObject({
      autoReload: true, editorMode: 'wysiwyg', compareModeActive: false,
    });
  });

  it('restores the selected panel and its settings after opening another tab', () => {
    const registry = new PanelStateRegistry<object>();
    const first = registry.register('a', {});
    registry.activate('a');
    registry.update('a', { autoReload: false, editorMode: 'review', compareModeActive: true });
    const second = registry.register('b', {});
    registry.activate('b');
    expect(registry.active).toBe(second);
    registry.activate('a');
    expect(registry.active).toBe(first);
    expect(registry.active).toMatchObject({ autoReload: false, editorMode: 'review', compareModeActive: true });
  });

  it('updates a background sender without changing the active panel or its state', () => {
    const registry = new PanelStateRegistry<object>();
    const background = registry.register('a', {});
    const foreground = registry.register('b', {});
    registry.activate('b');
    registry.update('a', { autoReload: false, editorMode: 'source', compareModeActive: true });
    expect(registry.active).toBe(foreground);
    expect(foreground).toMatchObject({ autoReload: true, editorMode: 'wysiwyg', compareModeActive: false });
    expect(background).toMatchObject({ autoReload: false, editorMode: 'source', compareModeActive: true });
    registry.update('b', { editorMode: 'review' });
    expect(registry.active).toMatchObject({ autoReload: true, editorMode: 'review', compareModeActive: false });
  });

  it('only clears active when removing that panel and does not select a fallback', () => {
    const registry = new PanelStateRegistry<object>();
    registry.register('a', {});
    const second = registry.register('b', {});
    registry.activate('b');
    registry.remove('a');
    expect(registry.active).toBe(second);
    registry.register('c', {});
    registry.remove('b');
    expect(registry.active).toBeNull();
    expect(registry.activate('b')).toBeNull();
    expect(registry.update('b', { autoReload: false })).toBeNull();
  });

  it('ignores unknown keys without disturbing the active panel', () => {
    const registry = new PanelStateRegistry<object>();
    const state = registry.register('a', {});
    registry.activate('a');
    expect(registry.activate('missing')).toBeNull();
    expect(registry.update('missing', { editorMode: 'source' })).toBeNull();
    registry.remove('missing');
    expect(registry.active).toBe(state);
  });
});
