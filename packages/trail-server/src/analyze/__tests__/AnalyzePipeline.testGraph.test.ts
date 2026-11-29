import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import { CodeGraphService } from '../CodeGraphService';
import { GraphQueryEngine } from '../GraphQueryEngine';
import { runAnalyzeCurrentCodePipeline } from '../AnalyzePipeline';

it('saves only production TrailGraph and generates queryable test import edges', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fr30-pipeline-'));
  try {
    const pkg = path.join(dir, 'packages/a');
    fs.mkdirSync(path.join(pkg, '__tests__'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'foo.ts'), 'export const foo = 1;');
    fs.writeFileSync(path.join(pkg, '__tests__/foo.test.ts'), "import { foo } from '../foo'; export const result = foo;");
    const tsconfigPath = path.join(pkg, 'tsconfig.json');
    fs.writeFileSync(tsconfigPath, JSON.stringify({ include: ['**/*.ts'] }));
    const repoName = path.basename(dir);
    const trailDb = await createTestTrailDatabase();
    const save = jest.spyOn(trailDb, 'saveCurrentGraph');
    const codeGraphService = new CodeGraphService({ repositories: [{ id: repoName, label: repoName, path: dir }], trailDb });
    const generate = jest.spyOn(codeGraphService, 'generate');
    await runAnalyzeCurrentCodePipeline({ analysisRoot: dir, tsconfigPath, compute: { kind: 'in-host' }, trailDb, codeGraphService,
      callbacks: { notifyProgress: () => {}, notifyCodeGraphProgress: () => {}, notifyCodeGraphUpdated: () => {}, notifyModelUpdated: () => {} },
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].nodes.every(n => !n.filePath.includes('__tests__'))).toBe(true);
    const input = generate.mock.calls[0][1]?.trailGraphByRepoId?.[repoName];
    expect(input?.nodes.some(n => n.filePath === 'packages/a/__tests__/foo.test.ts')).toBe(true);
    const graph = trailDb.getCurrentCodeGraph(repoName)!;
    expect(graph).not.toBeNull();
    const explanation = new GraphQueryEngine(graph).explain(repoName + ':packages/a/__tests__/foo.test');
    expect(explanation?.node).toHaveProperty('isTest', true);
    expect(explanation?.outgoing).toContainEqual(expect.objectContaining({ target: repoName + ':packages/a/foo' }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
