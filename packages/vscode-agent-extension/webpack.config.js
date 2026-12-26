//@ts-check
'use strict';

const path = require('path');

/** @typedef {import('webpack').Configuration} WebpackConfig **/

/** @type WebpackConfig */
const extensionConfig = {
  target: 'node',
  mode: 'none',
  entry: {
    // VS Code 拡張本体
    extension: './src/extension.ts',
    // agent 拡張が spawn する常駐ワーカー。node:sqlite を import するのはこのバンドルのみ。
    'agent-status-worker': './src/worker/agentStatusWorkerEntry.ts',
    airspace: './src/airspace/airspaceEntry.ts',
    // ~/.claude/scripts/memory-hook.cjs として配置する、記憶層のフック。
    'memory-hook': './src/memory/memoryHookEntry.ts',
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    libraryTarget: 'commonjs2',
  },
  externals: {
    vscode: 'commonjs vscode',
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules[\\/](?!@anytime-markdown[\\/](agent-core|vscode-common|section-lock-core|process-core))/,
        use: [
          {
            loader: 'ts-loader',
            options: {
              configFile: path.resolve(__dirname, 'tsconfig.json'),
              allowTsInNodeModules: true,
              transpileOnly: true,
            },
          },
        ],
      },
    ],
  },
  devtool: 'nosources-source-map',
};

// vscode:uninstall が VS Code の外の node で実行するスクリプト。vscode モジュールが無いので別の設定にする。
// vscode-common の入口は vscode を読み込むモジュールも再輸出しており、そのまま束ねると起動時に失敗する。
// このバンドルが使うのは writeFileAtomic だけなので、その実体へ向ける。
/** @type WebpackConfig */
const uninstallConfig = {
  ...extensionConfig,
  entry: { uninstall: './src/uninstall/uninstallEntry.ts' },
  externals: {},
  resolve: {
    ...extensionConfig.resolve,
    alias: {
      '@anytime-markdown/vscode-common$': path.resolve(__dirname, '../vscode-common/src/mcp/atomicWrite.ts'),
    },
  },
};

module.exports = [extensionConfig, uninstallConfig];
