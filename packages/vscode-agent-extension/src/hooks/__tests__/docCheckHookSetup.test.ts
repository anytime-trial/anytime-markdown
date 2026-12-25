import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  DOC_CHECK_COMMAND, DOC_CHECK_MARKER, DOC_CHECK_SCRIPT_REL_PATH, upsertDocCheckHook,
  removeDocCheckHook, reconcileDocCheckHook,
} from '../docCheckHookSetup';

const desired = { hooks: [{ type: 'command', command: DOC_CHECK_COMMAND, timeout: 10 }] };
// 同じコマンドで timeout だけが違う、以前の登録
const old = { hooks: [{ type: 'command', command: DOC_CHECK_COMMAND, timeout: 30 }] };
const other = { hooks: [{ type: 'command', command: 'echo other' }] };

describe('hook settings transforms', () => {
  it('adds the entry without mutating input and is idempotent', () => {
    const input = { custom: true, hooks: { PreToolUse: [other], Stop: [other] } };
    const snapshot = JSON.stringify(input);
    const first = upsertDocCheckHook(input);
    expect(first.changed).toBe(true);
    expect(first.settings).toEqual({ custom: true, hooks: { PreToolUse: [other], Stop: [other, desired] } });
    expect(JSON.stringify(input)).toBe(snapshot);
    const second = upsertDocCheckHook(first.settings);
    expect(second.changed).toBe(false);
    expect(second.settings).toEqual(first.settings);
  });

  it('replaces old commands and collapses duplicates while preserving other Stop entries', () => {
    const result = upsertDocCheckHook({ hooks: { Stop: [old, other, desired] } });
    expect(result.changed).toBe(true);
    expect(result.settings).toEqual({ hooks: { Stop: [other, desired] } });
  });

  it('removes only marked entries and cleans empty keys', () => {
    expect(removeDocCheckHook({ hooks: { Stop: [old, other, desired] } })).toEqual({
      changed: true, settings: { hooks: { Stop: [other] } },
    });
    expect(removeDocCheckHook({ hooks: { Stop: [desired] }, custom: 1 })).toEqual({
      changed: true, settings: { custom: 1 },
    });
    expect(removeDocCheckHook({ hooks: { Stop: [other] } }).changed).toBe(false);
  });
});

describe('利用者のフックを残す', () => {
  const mine = { type: 'command', command: 'my-notify.sh' };
  const chained = { hooks: [{ type: 'command', command: `${DOC_CHECK_COMMAND} && own.sh` }] };
  const shared = { matcher: '', hooks: [desired.hooks[0], mine] };

  it('登録では、同じエントリにある利用者のハンドラと、後ろへ処理をつなげたコマンドを残す', () => {
    const result = upsertDocCheckHook({ hooks: { Stop: [shared, chained] } });
    expect(result.settings).toEqual({ hooks: { Stop: [{ matcher: '', hooks: [mine] }, chained, desired] } });
    expect(upsertDocCheckHook(result.settings).changed).toBe(false);
  });

  it('別の場所に置いた同名のスクリプトを呼ぶフックは、利用者のものとして残す', () => {
    const elsewhere = { hooks: [{ type: 'command', command: `node /opt/custom/${DOC_CHECK_MARKER}` }] };
    expect(upsertDocCheckHook({ hooks: { Stop: [elsewhere] } }).settings).toEqual({ hooks: { Stop: [elsewhere, desired] } });
    expect(removeDocCheckHook({ hooks: { Stop: [elsewhere] } }).changed).toBe(false);
  });

  it('削除でも、利用者のハンドラとつなげたコマンドを残す', () => {
    expect(removeDocCheckHook({ hooks: { Stop: [shared, chained] } })).toEqual({
      changed: true, settings: { hooks: { Stop: [{ matcher: '', hooks: [mine] }, chained] } },
    });
    expect(removeDocCheckHook({ hooks: { Stop: [chained] } }).changed).toBe(false);
  });
});

describe('reconcileDocCheckHook', () => {
  const dirs: string[] = [];
  const workspace = (withScript = true) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-check-'));
    dirs.push(dir);
    if (withScript) {
      const script = path.join(dir, DOC_CHECK_SCRIPT_REL_PATH);
      fs.mkdirSync(path.dirname(script), { recursive: true });
      fs.writeFileSync(script, '');
    }
    return dir;
  };
  const settingsFile = (dir: string) => path.join(dir, '.claude', 'settings.local.json');
  const writeSettings = (dir: string, content: string) => {
    fs.writeFileSync(settingsFile(dir), content);
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('creates settings on enable and removes the hook on disable', () => {
    const workspaceFsPath = workspace();
    const log = jest.fn();
    const file = path.join(workspaceFsPath, '.claude', 'settings.local.json');
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: true, log })).toBe('registered');
    expect(fs.readFileSync(file, 'utf8')).toBe(`${JSON.stringify({ hooks: { Stop: [desired] } }, null, 2)}\n`);
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: false, log })).toBe('removed');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({});
  });

  it('leaves invalid JSON untouched and reports skipped', () => {
    const workspaceFsPath = workspace();
    const dir = path.join(workspaceFsPath, '.claude');
    const file = path.join(dir, 'settings.local.json');
    fs.writeFileSync(file, '{invalid');
    const log = jest.fn();
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: true, log })).toBe('skipped');
    expect(fs.readFileSync(file, 'utf8')).toBe('{invalid');
    expect(log).toHaveBeenCalledWith('error', expect.any(String));
  });

  it('keeps existing keys and other hooks when registering through the file', () => {
    const workspaceFsPath = workspace();
    writeSettings(workspaceFsPath, JSON.stringify({ permissions: { allow: ['x'] }, hooks: { PreToolUse: [other], Stop: [other] } }));
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: true, log: jest.fn() })).toBe('registered');
    expect(JSON.parse(fs.readFileSync(settingsFile(workspaceFsPath), 'utf8'))).toEqual({
      permissions: { allow: ['x'] }, hooks: { PreToolUse: [other], Stop: [other, desired] },
    });
  });

  it('skips settings whose top level is not an object', () => {
    const workspaceFsPath = workspace();
    writeSettings(workspaceFsPath, '[]');
    const log = jest.fn();
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: true, log })).toBe('skipped');
    expect(fs.readFileSync(settingsFile(workspaceFsPath), 'utf8')).toBe('[]');
    expect(log).toHaveBeenCalledWith('error', expect.any(String));
  });

  it('does not register, and removes an existing hook, when the script is missing', () => {
    const workspaceFsPath = workspace(false);
    const log = jest.fn();
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: true, log })).toBe('unchanged');
    expect(fs.existsSync(settingsFile(workspaceFsPath))).toBe(false);
    fs.mkdirSync(path.dirname(settingsFile(workspaceFsPath)), { recursive: true });
    writeSettings(workspaceFsPath, JSON.stringify({ hooks: { Stop: [other, desired] } }));
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: true, log })).toBe('removed');
    expect(JSON.parse(fs.readFileSync(settingsFile(workspaceFsPath), 'utf8'))).toEqual({ hooks: { Stop: [other] } });
  });

  it('does not write settings when unchanged', () => {
    const workspaceFsPath = workspace();
    const log = jest.fn();
    const file = path.join(workspaceFsPath, '.claude', 'settings.local.json');
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: false, log })).toBe('unchanged');
    expect(fs.existsSync(file)).toBe(false);
    reconcileDocCheckHook({ workspaceFsPath, enabled: true, log });
    const before = fs.statSync(file).mtimeMs;
    expect(reconcileDocCheckHook({ workspaceFsPath, enabled: true, log })).toBe('unchanged');
    expect(fs.statSync(file).mtimeMs).toBe(before);
  });
});
