import * as vscode from 'vscode';

import { handleDaemonLifecycle } from '../trail/daemonLifecycle';
import { TrailLogger } from '../utils/TrailLogger';

describe('handleDaemonLifecycle', () => {
  let showError: jest.Mock;
  let execute: jest.Mock;
  let logError: jest.SpyInstance;

  beforeEach(() => {
    showError = jest.fn().mockResolvedValue(undefined);
    execute = jest.fn().mockResolvedValue(undefined);
    (vscode.window as unknown as { showErrorMessage: jest.Mock }).showErrorMessage = showError;
    (vscode.commands as unknown as { executeCommand: jest.Mock }).executeCommand = execute;
    logError = jest.spyOn(TrailLogger, 'error').mockImplementation(() => {});
    jest.spyOn(TrailLogger, 'info').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('自動復帰できるクラッシュはログに残し、通知は出さない', () => {
    handleDaemonLifecycle({ kind: 'crashed', code: 1, signal: null, restartInMs: 1000 });
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('code=1'));
    expect(showError).not.toHaveBeenCalled();
  });

  it('復帰を断念したら通知し、選択されたらウィンドウをリロードする', async () => {
    showError.mockResolvedValue('Reload Window');
    handleDaemonLifecycle({ kind: 'gaveUp', code: null, signal: 'SIGKILL' });
    await Promise.resolve();
    await Promise.resolve();
    expect(showError).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith('workbench.action.reloadWindow');
  });

  it('再起動後の初期化失敗は、失敗した処理名を添えて通知する', () => {
    handleDaemonLifecycle({ kind: 'replayFailed', method: 'startHttpServer', error: 'x' });
    expect(showError).toHaveBeenCalledWith(expect.stringContaining('startHttpServer'), 'Reload Window');
  });
});
