// 単体テスト用の VS Code API 最小モック。テストが触る面だけを持つ。

export interface MockUri {
	readonly fsPath: string;
	readonly path: string;
	toString(): string;
}

const uri = (path: string): MockUri => ({ fsPath: path, path, toString: () => path });

export const Uri = {
	file: uri,
	joinPath: (base: MockUri, ...parts: string[]): MockUri => uri([base.path, ...parts].join('/')),
};

export class Range {
	public constructor(
		public readonly startLine: number,
		public readonly startCharacter: number,
		public readonly endLine: number,
		public readonly endCharacter: number,
	) {}
}

export class WorkspaceEdit {
	public readonly edits: { uri: MockUri; range: Range; text: string }[] = [];

	public replace(target: MockUri, range: Range, text: string): void {
		this.edits.push({ uri: target, range, text });
	}
}

export enum ColorThemeKind { Light = 1, Dark = 2, HighContrast = 3, HighContrastLight = 4 }

// 以下は vscode-common が読み込み時に継承するクラス
export enum TreeItemCollapsibleState {
	None = 0,
	Collapsed = 1,
	Expanded = 2,
}

export class TreeItem {
	public description?: string;
	public tooltip?: string;
	public contextValue?: string;
	public iconPath?: unknown;
	public resourceUri?: unknown;
	public command?: { command: string; title: string; arguments?: unknown[] };

	public constructor(
		public readonly label: string,
		public readonly collapsibleState?: TreeItemCollapsibleState,
	) {}
}

export class ThemeIcon {
	public constructor(public readonly id: string) {}
}

export class EventEmitter<T> {
	private readonly listeners: ((value: T) => void)[] = [];

	public readonly event = (listener: (value: T) => void) => {
		this.listeners.push(listener);
		return { dispose: () => undefined };
	};

	public fire(value: T): void {
		for (const listener of this.listeners) listener(value);
	}

	public dispose(): void {
		this.listeners.length = 0;
	}
}

const disposable = () => ({ dispose: () => undefined });

export const workspace = {
	workspaceFolders: undefined as unknown[] | undefined,
	applyEdit: jest.fn(),
	onDidChangeTextDocument: jest.fn(disposable),
	fs: { stat: jest.fn(), readFile: jest.fn(), writeFile: jest.fn(), delete: jest.fn() },
};

export const window = {
	activeColorTheme: { kind: ColorThemeKind.Light },
	onDidChangeActiveColorTheme: jest.fn(disposable),
	registerCustomEditorProvider: jest.fn(disposable),
	showErrorMessage: jest.fn(),
	showInputBox: jest.fn(),
	showWarningMessage: jest.fn(),
};

export const commands = { registerCommand: jest.fn(disposable), executeCommand: jest.fn() };

export const env = { language: 'en' };
