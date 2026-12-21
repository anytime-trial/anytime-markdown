import { parseLinkHref } from '../linkHref';

describe('parseLinkHref', () => {
  it.each([
    ['other.md#L12', { path: 'other.md', line: 11, anchor: null }],
    ['code.ts#L0', { path: 'code.ts', line: 0, anchor: null }],
    ['other.md#見出し', { path: 'other.md', line: null, anchor: '見出し' }],
    ['%E8%A6%8B.md#%E8%A6%8B%E5%87%BA%E3%81%97', { path: '見.md', line: null, anchor: '見出し' }],
    ['other%23name.md#part%23two', { path: 'other#name.md', line: null, anchor: 'part#two' }],
    ['other%23L12.md', { path: 'other#L12.md', line: null, anchor: null }],
    ['other.md#%4C12', { path: 'other.md', line: 11, anchor: null }],
    ['bad%E8.md#%E8', { path: 'bad%E8.md', line: null, anchor: '%E8' }],
    ['bad%.md#%E8%A6%8B', { path: 'bad%.md', line: null, anchor: '見' }],
    ['%E8%A6%8B.md#bad%GG', { path: '見.md', line: null, anchor: 'bad%GG' }],
    ['other.md', { path: 'other.md', line: null, anchor: null }],
    ['other.md#', { path: 'other.md', line: null, anchor: '' }],
    ['#', { path: '', line: null, anchor: '' }],
    ['#見出し', { path: '', line: null, anchor: '見出し' }],
    ['#L12', { path: '', line: 11, anchor: null }],
    ['', { path: '', line: null, anchor: null }],
    ['other.md#part#L12', { path: 'other.md', line: null, anchor: 'part#L12' }],
  ])('%s をパス・行・アンカーへ分離する', (href, expected) => {
    expect(parseLinkHref(href)).toEqual(expected);
  });
});
