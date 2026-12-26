// scripts/lib-publish/publish-flow.mjs のユニットテスト
// 実行: node --test scripts/lib-publish/publish-flow.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { publishWithApproval } from './publish-flow.mjs';

const LIBS = [{ name: '@anytime-trial/a', version: '1.0.0' }, { name: '@anytime-trial/b', version: '1.0.0' }];

/** 答えを順に返す入力と、呼び出しを記録する公開の代役を作る。 */
function harness({ answers = [], secrets = [], results = [], unchanged = () => true } = {}) {
  const published = [];
  const logs = [];
  return {
    published,
    logs,
    deps: {
      ask: async () => answers.shift() ?? '',
      askSecret: async () => secrets.shift() ?? '',
      publishOne: (lib, otp) => {
        published.push(`${lib.name}:${otp}`);
        return results.length > 0 ? results.shift() : true;
      },
      isUnchanged: unchanged,
      log: (message) => logs.push(message),
    },
  };
}

test('publishWithApproval: yes 以外の答えでは 1 本も公開しない', async () => {
  for (const answer of ['no', '', 'y', 'YES', ' yes']) {
    const h = harness({ answers: [answer] });
    await assert.rejects(publishWithApproval(LIBS, h.deps), /取りやめた/);
    assert.deepEqual(h.published, []);
  }
});

test('publishWithApproval: yes と 6 桁のコードで、順に全部を公開する', async () => {
  const h = harness({ answers: ['yes'], secrets: ['123456'] });
  await publishWithApproval(LIBS, h.deps);
  assert.deepEqual(h.published, ['@anytime-trial/a:123456', '@anytime-trial/b:123456']);
});

test('publishWithApproval: 6 桁の数字でないコードは受け取り直す', async () => {
  const h = harness({ answers: ['yes'], secrets: ['12ab', '1234567', '654321'] });
  await publishWithApproval(LIBS, h.deps);
  assert.deepEqual(h.published, ['@anytime-trial/a:654321', '@anytime-trial/b:654321']);
});

test('publishWithApproval: 空のコードは、ブラウザでの確認として渡す', async () => {
  const h = harness({ answers: ['yes'], secrets: [''] });
  await publishWithApproval(LIBS, h.deps);
  assert.deepEqual(h.published, ['@anytime-trial/a:', '@anytime-trial/b:']);
});

test('publishWithApproval: 途中で失敗したら、新しいコードで失敗した版から続ける', async () => {
  const h = harness({ answers: ['yes', 'yes'], secrets: ['111111', '222222'], results: [true, false, true] });
  await publishWithApproval(LIBS, h.deps);
  assert.deepEqual(h.published, ['@anytime-trial/a:111111', '@anytime-trial/b:111111', '@anytime-trial/b:222222']);
});

test('publishWithApproval: 失敗の後に yes と答えなければ、そこで止める', async () => {
  const h = harness({ answers: ['yes', 'no'], secrets: ['111111'], results: [false] });
  await assert.rejects(publishWithApproval(LIBS, h.deps), /途中で止まった/);
  assert.deepEqual(h.published, ['@anytime-trial/a:111111']);
});

test('publishWithApproval: 承認の後に配布物が変わっていたら、その版から先を公開しない', async () => {
  const h = harness({ answers: ['yes'], secrets: ['123456'], unchanged: (lib) => lib.name !== '@anytime-trial/b' });
  await assert.rejects(publishWithApproval(LIBS, h.deps), /承認の後に変わった/);
  assert.deepEqual(h.published, ['@anytime-trial/a:123456']);
});
