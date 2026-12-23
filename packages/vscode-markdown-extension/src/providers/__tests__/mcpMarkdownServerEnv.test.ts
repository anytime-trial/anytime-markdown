import { buildMcpMarkdownServerEnv } from '../mcpMarkdownServerEnv';

describe('buildMcpMarkdownServerEnv', () => {
  // デスクトップ版の process.execPath は Electron 本体で、この指定が無いと Node として起動しない
  it('runs the Electron binary as Node', () => {
    expect(buildMcpMarkdownServerEnv(undefined)).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
  });

  it('passes the workspace root', () => {
    expect(buildMcpMarkdownServerEnv('/ws')).toEqual({
      ELECTRON_RUN_AS_NODE: '1',
      ANYTIME_MARKDOWN_ROOT: '/ws',
    });
  });
});
