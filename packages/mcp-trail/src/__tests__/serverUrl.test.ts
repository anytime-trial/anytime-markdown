import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { writeServerEndpoint } from '@anytime-markdown/trail-activity/serverEndpoint';

import { resolveServerUrl } from '../serverUrl';

describe('resolveServerUrl', () => {
  const configured = 'http://localhost:19841';
  const savedHome = process.env['TRAIL_HOME'];
  let workspacePath: string;
  let dbPath: string;

  beforeEach(() => {
    delete process.env['TRAIL_HOME'];
    workspacePath = mkdtempSync(join(tmpdir(), 'mcp-server-url-'));
    const dbDir = join(workspacePath, '.anytime', 'trail', 'db');
    mkdirSync(dbDir, { recursive: true });
    dbPath = join(dbDir, 'activity.db');
    writeFileSync(dbPath, '');
  });

  afterEach(() => {
    if (savedHome !== undefined) process.env['TRAIL_HOME'] = savedHome;
    rmSync(workspacePath, { recursive: true, force: true });
  });

  it('daemon が別ポートで起動していれば、登録時の設定値でなく実際の URL を使う', () => {
    writeServerEndpoint(dbPath, 'http://localhost:19842');
    expect(resolveServerUrl({ configured, workspacePath })).toBe('http://localhost:19842');
  });

  it('ツール引数は最優先', () => {
    writeServerEndpoint(dbPath, 'http://localhost:19842');
    expect(resolveServerUrl({ argument: 'http://localhost:1', configured, workspacePath })).toBe('http://localhost:1');
  });

  it('稼働中のサーバーが分からなければ設定値、それも無ければ既定値', () => {
    expect(resolveServerUrl({ configured, workspacePath })).toBe(configured);
    expect(resolveServerUrl({ workspacePath })).toBe('http://localhost:19841');
    expect(resolveServerUrl({ configured, workspacePath: join(workspacePath, 'none') })).toBe(configured);
  });
});
