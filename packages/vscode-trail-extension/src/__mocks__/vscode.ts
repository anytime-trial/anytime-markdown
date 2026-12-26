// VS Code API minimal mock for unit testing

export const Uri = {
  file: (path: string) => ({ scheme: 'file', fsPath: path, path, toString: () => path }),
  parse: (str: string) => ({ scheme: 'file', fsPath: str, path: str, toString: () => str }),
};

export enum TreeItemCollapsibleState {
  None = 0,
  Collapsed = 1,
  Expanded = 2,
}

export class TreeItem {
  label: string;
  collapsibleState?: TreeItemCollapsibleState;
  description?: string;
  tooltip?: string;
  contextValue?: string;
  iconPath?: unknown;
  resourceUri?: unknown;
  command?: unknown;

  constructor(label: string, collapsibleState?: TreeItemCollapsibleState) {
    this.label = label;
    this.collapsibleState = collapsibleState;
  }
}

export const ThemeIcon = class {
  constructor(public id: string) {}
};

export const ThemeColor = class {
  constructor(public id: string) {}
};

export const window = {
  showInformationMessage: jest.fn(),
  showWarningMessage: jest.fn(),
  showErrorMessage: jest.fn(),
  showInputBox: jest.fn(),
  showQuickPick: jest.fn(),
  createOutputChannel: jest.fn(() => ({
    appendLine: jest.fn(),
    dispose: jest.fn(),
  })),
  withProgress: jest.fn(),
  showOpenDialog: jest.fn(),
  createTerminal: jest.fn(() => ({
    show: jest.fn(),
    sendText: jest.fn(),
    dispose: jest.fn(),
  })),
  tabGroups: {
    all: [],
    close: jest.fn(),
  },
};

export const workspace = {
  getConfiguration: jest.fn(() => ({
    get: jest.fn(),
    update: jest.fn(),
  })),
  isTrusted: true,
  workspaceFolders: [],
  getWorkspaceFolder: jest.fn(),
  onDidChangeConfiguration: jest.fn(),
  fs: {
    readFile: jest.fn(),
    writeFile: jest.fn(),
    stat: jest.fn(),
    readDirectory: jest.fn(),
    delete: jest.fn(),
    rename: jest.fn(),
    copy: jest.fn(),
    createDirectory: jest.fn(),
  },
};

export const commands = {
  registerCommand: jest.fn(),
  executeCommand: jest.fn(),
  getCommands: jest.fn(),
};

export const EventEmitter = class {
  fire = jest.fn();
  event = jest.fn();
  dispose = jest.fn();
};

export enum ProgressLocation {
  Notification = 15,
  Window = 10,
}

export enum FileType {
  Unknown = 0,
  File = 1,
  Directory = 2,
  SymbolicLink = 64,
}

export const extensions = {
  getExtension: jest.fn(),
};

export class Position {
  constructor(public readonly line: number, public readonly character: number) {}
}

export class Range {
  constructor(public readonly start: Position, public readonly end: Position) {}
}

export class CodeLens {
  isResolved = true;
  constructor(
    public readonly range: Range,
    public command?: { command: string; title: string; arguments?: unknown[] },
  ) {}
}

export enum DiagnosticSeverity {
  Error = 0,
  Warning = 1,
  Information = 2,
  Hint = 3,
}

export class Diagnostic {
  source?: string;
  code?: string;

  constructor(
    public readonly range: Range,
    public readonly message: string,
    public readonly severity: DiagnosticSeverity = DiagnosticSeverity.Error,
  ) {}
}

export interface FakeDiagnosticCollection {
  set: jest.Mock;
  clear: jest.Mock;
  delete: jest.Mock;
  dispose: jest.Mock;
  entries: () => [string, Diagnostic[]][];
}

export function createFakeDiagnosticCollection(): FakeDiagnosticCollection {
  const store = new Map<string, Diagnostic[]>();

  return {
    set: jest.fn((uri: { fsPath: string }, diagnostics: Diagnostic[]) => {
      store.set(uri.fsPath, diagnostics);
    }),
    clear: jest.fn(() => store.clear()),
    delete: jest.fn((uri: { fsPath: string }) => store.delete(uri.fsPath)),
    dispose: jest.fn(() => store.clear()),
    entries: () => [...store.entries()],
  };
}

export const languages = {
  registerCodeLensProvider: jest.fn(),
  createDiagnosticCollection: jest.fn(() => createFakeDiagnosticCollection()),
};

export const RelativePattern = class {
  constructor(public base: unknown, public pattern: string) {}
};

export enum ShellQuoting {
  Escape = 1,
  Strong = 2,
  Weak = 3,
}

export enum TaskRevealKind {
  Always = 1,
  Silent = 2,
  Never = 3,
}

export enum TaskPanelKind {
  Shared = 1,
  Dedicated = 2,
  New = 3,
}

export class ShellExecution {
  constructor(
    public command: string,
    public args: unknown[],
    public options?: { cwd?: string; env?: Record<string, string> },
  ) {}
}

export class Task {
  presentationOptions: unknown;
  constructor(
    public definition: unknown,
    public scope: unknown,
    public name: string,
    public source: string,
    public execution: unknown,
  ) {}
}

export const tasks = {
  executeTask: jest.fn(),
};
