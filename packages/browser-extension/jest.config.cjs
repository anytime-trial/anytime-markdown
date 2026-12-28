const base = require('../../jest.config.base');
/** @type {import('jest').Config} */
module.exports = {
  ...base,
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  setupFiles: ['<rootDir>/jest.setup.cjs'],
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    // editor.ts は esbuild が変換だけを行う入口なので、ここでも型検査をしない
    '^.+\\.[jt]s$': ['ts-jest', { isolatedModules: true, tsconfig: { allowJs: true, module: 'CommonJS', target: 'ES2022', types: ['jest', 'node'] } }],
  },
};
