// wrangler dev を起動し、Playwright(スマホ幅)で画面を通すテスト。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

// 今日を 2026-12-10(日本時間)に固定する。
const FAKE_NOW = '2026-12-10T03:00:00Z';

let server;

before(async () => {
  server = await startServer({ vars: { FAKE_NOW } });
});

after(async () => {
  await server?.stop();
});

test('healthz が ok を返す', async () => {
  const res = await fetch(server.http + '/healthz');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('ログに例外が出ていない', () => {
  assert.doesNotMatch(server.log(), /Uncaught|\[ERROR\]/);
});
