export interface PanelSettings {
  autoReload: boolean;
  editorMode: string;
  compareModeActive: boolean;
}

export interface PanelState<Panel> extends PanelSettings {
  readonly uri: string;
  readonly panel: Panel;
}

export class PanelStateRegistry<Panel> {
  private readonly states = new Map<string, PanelState<Panel>>();
  private activeUri: string | null = null;

  public get active(): PanelState<Panel> | null {
    return this.activeUri === null ? null : this.states.get(this.activeUri) ?? null;
  }

  public register(uri: string, panel: Panel): PanelState<Panel> {
    const state: PanelState<Panel> = {
      uri, panel, autoReload: true, editorMode: 'wysiwyg', compareModeActive: false,
    };
    this.states.set(uri, state);
    return state;
  }

  public activate(uri: string): PanelState<Panel> | null {
    const state = this.states.get(uri);
    if (!state) { return null; }
    this.activeUri = uri;
    return state;
  }

  public update(uri: string, settings: Partial<PanelSettings>): PanelState<Panel> | null {
    const state = this.states.get(uri);
    if (!state) { return null; }
    Object.assign(state, settings);
    return state;
  }

  public remove(uri: string): void {
    this.states.delete(uri);
    if (this.activeUri === uri) { this.activeUri = null; }
  }
}
