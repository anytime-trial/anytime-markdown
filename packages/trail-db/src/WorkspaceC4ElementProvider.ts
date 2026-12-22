import fs from 'node:fs';
import path from 'node:path';

import type { C4Element } from '@anytime-markdown/trail-activity';

import { type DbLogger, noopDbLogger } from './DbLogger';

export interface WorkspaceC4ElementProviderOptions {
  readonly workspaceRoot: string;
  /** 省略時はワークスペースルートのディレクトリ名 */
  readonly repoName?: string;
  readonly packagesDirName?: string;
  readonly logger?: DbLogger;
}

const DEFAULT_PACKAGES_DIR_NAME = 'packages';

/**
 * 設計書追随チェック用の C4 要素を供給する。
 *
 * 設計書の `c4Scope` は `pkg_<パッケージ名>` / `sys_<リポジトリ名>` 形式で要素を指す。
 * `c4Mapper` が変更ファイルを要素へ写像できるよう、ワークスペース構成
 * （`packages/<name>/package.json` の実在）から要素を決定論的に導出する。
 */
export class WorkspaceC4ElementProvider {
  private readonly workspaceRoot: string;
  private readonly repoName: string;
  private readonly packagesDirName: string;
  private readonly logger: DbLogger;
  private cached: readonly C4Element[] | null = null;

  constructor(options: WorkspaceC4ElementProviderOptions) {
    this.workspaceRoot = options.workspaceRoot;
    this.repoName = options.repoName ?? path.basename(options.workspaceRoot);
    this.packagesDirName = options.packagesDirName ?? DEFAULT_PACKAGES_DIR_NAME;
    this.logger = options.logger ?? noopDbLogger;
  }

  listElements(): readonly C4Element[] {
    if (this.cached) return this.cached;

    this.cached = this.deriveFromWorkspace();
    return this.cached;
  }

  private deriveFromWorkspace(): readonly C4Element[] {
    const systemId = `sys_${this.repoName}`;
    const elements: C4Element[] = [
      { id: systemId, type: 'system', name: this.repoName },
    ];

    const packagesRoot = path.join(this.workspaceRoot, this.packagesDirName);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(packagesRoot, { withFileTypes: true });
    } catch (error) {
      this.logger.warn(`Failed to read packages directory: ${packagesRoot}: ${formatError(error)}`);
      return elements;
    }

    const packageNames = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => fs.existsSync(path.join(packagesRoot, name, 'package.json')))
      .sort((left, right) => left.localeCompare(right));

    for (const name of packageNames) {
      elements.push({
        id: `pkg_${name}`,
        type: 'container',
        name,
        boundaryId: systemId,
      });
    }

    return elements;
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
