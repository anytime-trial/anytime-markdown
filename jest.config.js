/** @type {import('jest').Config} */
const config = {
  projects: [
    "<rootDir>/packages/markdown-editor",
    "<rootDir>/libs/spreadsheet-core",
    "<rootDir>/libs/spreadsheet-viewer",
    "<rootDir>/packages/web-app",
  ],
};

module.exports = config;
