// jsdom に無いが、拡張ページ（Chrome / Edge）には必ずある API を補う
const { TextEncoder } = require('node:util');
globalThis.TextEncoder ??= TextEncoder;
