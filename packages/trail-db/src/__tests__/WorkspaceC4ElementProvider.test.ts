import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { WorkspaceC4ElementProvider } from '../WorkspaceC4ElementProvider';

function writePackage(root: string, name: string): void {
  const dir = path.join(root, 'packages', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: `@anytime-markdown/${name}` }),
  );
}

describe('WorkspaceC4ElementProvider', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-c4-provider-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('derives one container element per workspace package plus the system root', () => {
    writePackage(root, 'trail-activity');
    writePackage(root, 'trail-db');

    const elements = new WorkspaceC4ElementProvider({
      workspaceRoot: root,
      repoName: 'anytime-markdown',
    }).listElements();

    expect(elements).toEqual([
      { id: 'sys_anytime-markdown', type: 'system', name: 'anytime-markdown' },
      {
        id: 'pkg_trail-activity',
        type: 'container',
        name: 'trail-activity',
        boundaryId: 'sys_anytime-markdown',
      },
      {
        id: 'pkg_trail-db',
        type: 'container',
        name: 'trail-db',
        boundaryId: 'sys_anytime-markdown',
      },
    ]);
  });

  it('ignores directories under packages/ that have no package.json', () => {
    writePackage(root, 'trail-activity');
    fs.mkdirSync(path.join(root, 'packages', 'scratch'), { recursive: true });

    const ids = new WorkspaceC4ElementProvider({ workspaceRoot: root, repoName: 'repo' })
      .listElements()
      .map((element) => element.id);

    expect(ids).toEqual(['sys_repo', 'pkg_trail-activity']);
  });

  it('returns only the system element when the packages directory is missing', () => {
    const ids = new WorkspaceC4ElementProvider({ workspaceRoot: root, repoName: 'repo' })
      .listElements()
      .map((element) => element.id);

    expect(ids).toEqual(['sys_repo']);
  });
});
