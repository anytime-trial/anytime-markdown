/** フォルダ索引生成を子プロセスで実行する。 */
import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { MarkdownLogger } from '../utils/MarkdownLogger';

export interface DocIndexRunResult {
  readonly docIndexes: { readonly written: number; readonly unchanged: number; readonly skipped: number };
}

export class DocIndexRunner implements vscode.Disposable {
  private running = false;

  constructor(
    private readonly scriptPath: string,
    private readonly docsRoot: string,
  ) {}

  runOnce(): Promise<DocIndexRunResult | null> {
    if (this.running) {
      MarkdownLogger.info('[doc-index] already running; skip');
      return Promise.resolve(null);
    }
    this.running = true;
    return new Promise<DocIndexRunResult | null>((resolve) => {
      const child = spawn(process.execPath, [this.scriptPath], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ANYTIME_MARKDOWN_DOCS_ROOT: this.docsRoot },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
      child.stderr.on('data', (d: Buffer) => { MarkdownLogger.warn(`[doc-index] ${d.toString().trimEnd()}`); });
      child.on('error', (err) => {
        MarkdownLogger.error('[doc-index] spawn failed', err);
        this.running = false;
        resolve(null);
      });
      child.on('close', (code) => {
        this.running = false;
        if (code !== 0) {
          const tail = out.trim();
          MarkdownLogger.error(`[doc-index] exited with code=${code}${tail ? ` stdout=${tail}` : ''}`);
          resolve(null);
          return;
        }
        MarkdownLogger.info(`[doc-index] ${out.trim()}`);
        try {
          resolve(JSON.parse(out.trim()) as DocIndexRunResult);
        } catch (err) {
          MarkdownLogger.warn(`[doc-index] output parse failed: ${String(err)}`);
          resolve(null);
        }
      });
    });
  }

  dispose(): void {
    // 子プロセスは短命のため保持・kill 不要。
  }
}
