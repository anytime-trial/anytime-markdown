import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type * as http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { resolveAirspaceDir, writeEmergencyState } from '@anytime-markdown/agent-core';

import { EmergencyApiHandler } from '../EmergencyApiHandler';

interface CapturedResponse {
  status: number;
  body: unknown;
}

function createResponse(captured: CapturedResponse): http.ServerResponse {
  return {
    writeHead: (status: number) => {
      captured.status = status;
    },
    end: (payload?: string) => {
      captured.body = payload ? JSON.parse(payload) : undefined;
    },
  } as unknown as http.ServerResponse;
}

function createGetRequest(): http.IncomingMessage {
  return { method: 'GET', headers: {} } as unknown as http.IncomingMessage;
}

const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => silentLogger,
} as never;

describe('EmergencyApiHandler（読み取り専用）', () => {
  let repoRoot: string;
  let airspaceDir: string;
  let handler: EmergencyApiHandler;

  beforeEach(() => {
    repoRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'emergency-api-')));
    execFileSync('git', ['init'], { cwd: repoRoot, stdio: 'pipe' });
    airspaceDir = resolveAirspaceDir(repoRoot) as string;
    handler = new EmergencyApiHandler(silentLogger, { gitRepoRoot: repoRoot });
  });

  afterEach(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  });

  it('変更系の操作を持たない（Kill Switch は Agent 拡張、ロールバックは Trail 拡張のコマンドだけ）', () => {
    const methods = Object.getOwnPropertyNames(EmergencyApiHandler.prototype).filter((n) => n !== 'constructor');
    expect(methods).toEqual(['handleGetState']);
  });

  describe('GET /api/trail/emergency-state', () => {
    it('台帳が無ければ inactive を返す', () => {
      const captured: CapturedResponse = { status: 0, body: undefined };
      handler.handleGetState(createGetRequest(), createResponse(captured));

      expect(captured.status).toBe(200);
      expect(captured.body).toEqual({ active: false });
    });

    it('発動中は理由・発動者・発動時刻を返す', () => {
      writeEmergencyState(airspaceDir, {
        active: true,
        reason: 'runaway loop',
        triggeredBy: 'human',
        triggeredAt: '2026-07-16T10:00:00.000Z',
      });

      const captured: CapturedResponse = { status: 0, body: undefined };
      handler.handleGetState(createGetRequest(), createResponse(captured));

      expect(captured.status).toBe(200);
      expect(captured.body).toEqual({
        active: true,
        reason: 'runaway loop',
        triggeredBy: 'human',
        triggeredAt: '2026-07-16T10:00:00.000Z',
      });
    });

    it('gitRepoRoot 未設定なら 409（inactive と偽らない）', () => {
      const noRoot = new EmergencyApiHandler(silentLogger, {});
      const captured: CapturedResponse = { status: 0, body: undefined };
      noRoot.handleGetState(createGetRequest(), createResponse(captured));

      expect(captured.status).toBe(409);
    });

    it('git リポジトリでなければ 409', () => {
      const plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'emergency-api-plain-')));
      try {
        const notGit = new EmergencyApiHandler(silentLogger, { gitRepoRoot: plain });
        const captured: CapturedResponse = { status: 0, body: undefined };
        notGit.handleGetState(createGetRequest(), createResponse(captured));
        expect(captured.status).toBe(409);
      } finally {
        fs.rmSync(plain, { recursive: true, force: true });
      }
    });
  });
});
