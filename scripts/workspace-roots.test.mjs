// scripts/workspace-roots.mjs のユニットテスト
// 実行: node --test scripts/workspace-roots.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isWorkspacePackage, PRIVATE_SCOPE, PUBLISHED_SCOPE, workspacePackageBaseName } from './workspace-roots.mjs';

test('workspacePackageBaseName: 公開しないパッケージの接頭辞を除く', () => {
  assert.equal(workspacePackageBaseName(`${PRIVATE_SCOPE}markdown-editor`), 'markdown-editor');
});

test('workspacePackageBaseName: 公開するライブラリの接頭辞を除く', () => {
  assert.equal(workspacePackageBaseName(`${PUBLISHED_SCOPE}graph-core`), 'graph-core');
});

test('workspacePackageBaseName: 第三者のパッケージは undefined', () => {
  assert.equal(workspacePackageBaseName('react'), undefined);
  assert.equal(workspacePackageBaseName('@mui/material'), undefined);
});

test('workspacePackageBaseName: 接頭辞が似た別のスコープは undefined', () => {
  assert.equal(workspacePackageBaseName('@anytime-trial-x/foo'), undefined);
  assert.equal(workspacePackageBaseName('@anytime-markdown-x/foo'), undefined);
});

test('isWorkspacePackage: 2 つのスコープを workspace と判定する', () => {
  assert.equal(isWorkspacePackage('@anytime-markdown/web-app'), true);
  assert.equal(isWorkspacePackage('@anytime-trial/ui-core'), true);
  assert.equal(isWorkspacePackage('jest'), false);
});
