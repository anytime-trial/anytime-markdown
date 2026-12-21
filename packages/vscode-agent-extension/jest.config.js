const base = require('../../jest.config.base');

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  preset: 'ts-jest',
  testEnvironment: 'node',
  moduleFileExtensions: ['ts', 'tsx', 'js', 'cjs', 'json'],
  moduleNameMapper: {
    '^vscode$': '<rootDir>/src/__mocks__/vscode.ts',
  },
  // skills/ 配下の同梱スクリプト(.cjs)もテスト対象に含める。
  roots: ['<rootDir>/src', '<rootDir>/skills'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/skills/**/*.test.cjs'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
};
