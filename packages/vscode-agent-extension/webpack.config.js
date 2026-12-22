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

module.exports = extensionConfig;
