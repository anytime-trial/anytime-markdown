const base = require('../../jest.config.base');

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  preset: 'ts-jest',
  testEnvironment: 'node',
  moduleFileExtensions: ['ts', 'tsx', 'js', 'cjs', 'json'],
  moduleNameMapper: {
    '^vscode$': '<rootDir>/src/__mocks__/vscode.ts',
    // ビルド済みの out/ が古くても、ソースを見て検証する。
    '^@anytime-markdown/vscode-common$': '<rootDir>/../vscode-common/src/index.ts',
  },
  // skills/ 配下の同梱スクリプト(.cjs)もテスト対象に含める。
  roots: ['<rootDir>/src', '<rootDir>/skills'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/skills/**/*.test.cjs'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
};
