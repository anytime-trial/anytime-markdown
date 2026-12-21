interface Runner {
  runOnce(): unknown;
  dispose(): void;
}

interface DocIndexState {
  docsRoot: string;
  trusted: boolean;
  workspaceRoot: string | undefined;
}

export class DocIndexScheduler<T extends Runner> {
  private runner: T | undefined;
  private docsRoot: string | undefined;
  private workspaceRoot: string | undefined;
  private interval: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly createRunner: (docsRoot: string) => T,
    private readonly intervalMs: number,
  ) {}

  update(state: DocIndexState, initialRun = true): T | undefined {
    const docsRoot = state.docsRoot.trim();
    if (!state.trusted || !docsRoot || !state.workspaceRoot) {
      this.stop();
      return undefined;
    }
    if (this.runner && this.docsRoot === docsRoot && this.workspaceRoot === state.workspaceRoot) {
      return this.runner;
    }
    this.stop();
    const runner = this.createRunner(docsRoot);
    this.runner = runner;
    this.docsRoot = docsRoot;
    this.workspaceRoot = state.workspaceRoot;
    if (initialRun) void runner.runOnce();
    this.interval = setInterval(() => void runner.runOnce(), this.intervalMs);
    return runner;
  }

  dispose(): void {
    this.stop();
  }

  private stop(): void {
    if (this.interval !== undefined) clearInterval(this.interval);
    this.interval = undefined;
    this.runner?.dispose();
    this.runner = undefined;
    this.docsRoot = undefined;
    this.workspaceRoot = undefined;
  }
}
