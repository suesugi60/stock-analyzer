// wrangler dev を起動し、Playwright(スマホ幅)で画面を通すテスト。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer } from './helpers.mjs';

// 環境にプリインストールされた playwright は require でしか解決できない
const { chromium } = createRequire(import.meta.url)('playwright');

// 今日を 2026-12-10(日本時間)に固定する。
const FAKE_NOW = '2026-12-10T03:00:00Z';
const CONSULTANT = { name: '上杉コンサル', email: 'consultant@example.com', password: 'consult-pass-1' };
const MEMBER = { name: '公隆', email: 'member@example.com', password: 'member-pass-1' };

let server;
let browser;
// コンサルと営業マンは別々のブラウザ(Cookie を分ける)
let consultant;
let member;

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' };

async function newPage(contextHolder) {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { throw e; });
  contextHolder.ctx = ctx;
  contextHolder.page = page;
  return page;
}

before(async () => {
  server = await startServer({ vars: { FAKE_NOW, RECOVERY_KEY: 'recover-me' } });
  browser = await chromium.launch();
  consultant = {};
  member = {};
  await newPage(consultant);
  await newPage(member);
});

after(async () => {
  await browser?.close();
  await server?.stop();
});

const url = (p) => server.http + p;

test('healthz が ok を返す', async () => {
  const res = await fetch(url('/healthz'));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

// ---------- 初期設定とログイン ----------

test('未ログインで / を開くとログイン画面へ。利用者が0人なら初期設定の案内が出る', async () => {
  const { page } = consultant;
  await page.goto(url('/'));
  assert.match(page.url(), /\/login$/);
  await page.waitForSelector('text=初期設定');
});

test('初期設定でコンサルを作ると /admin に着く', async () => {
  const { page } = consultant;
  await page.goto(url('/setup'));
  await page.fill('input[name=name]', CONSULTANT.name);
  await page.fill('input[name=email]', CONSULTANT.email);
  await page.fill('input[name=password]', CONSULTANT.password);
  await page.fill('input[name=confirm]', CONSULTANT.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/admin$/);
  await page.waitForSelector(`text=${CONSULTANT.name}`);
});

test('初期設定は2回目は開けない', async () => {
  const res = await fetch(url('/setup'));
  assert.equal(res.status, 404);
});

test('間違ったパスワードを5回入れるとしばらくロックされる', async () => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  for (let i = 0; i < 5; i++) {
    await page.goto(url('/login'));
    await page.fill('input[name=email]', 'nobody@example.com');
    await page.fill('input[name=password]', 'wrong-password');
    await page.click('button[type=submit]');
    await page.waitForSelector('.error');
  }
  await page.goto(url('/login'));
  await page.fill('input[name=email]', 'nobody@example.com');
  await page.fill('input[name=password]', 'wrong-password');
  await page.click('button[type=submit]');
  await page.waitForSelector('text=しばらく待って');
  await ctx.close();
});

test('ログアウトするとログイン画面に戻り、再ログインできる', async () => {
  const { page } = consultant;
  await page.goto(url('/admin'));
  await page.click('form[action="/logout"] button');
  await page.waitForURL(/\/login$/);
  const res = await fetch(url('/admin'), { redirect: 'manual' });
  assert.equal(res.status, 303);
  await page.fill('input[name=email]', CONSULTANT.email);
  await page.fill('input[name=password]', CONSULTANT.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/admin$/);
});

test('Origin が違う POST は拒否される', async () => {
  const res = await fetch(url('/login'), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example.com' },
    body: 'email=a%40b.c&password=x',
  });
  assert.equal(res.status, 403);
});

// ---------- 招待と営業マンの登録 ----------

let inviteLink;

test('コンサルが招待リンクを作る', async () => {
  const { page } = consultant;
  await page.goto(url('/admin/invites'));
  await page.fill('input[name=email]', MEMBER.email);
  await page.fill('input[name=name]', MEMBER.name);
  await page.click('form[action="/admin/invites"] button[type=submit]');
  const link = await page.waitForSelector('.notice a');
  inviteLink = await link.getAttribute('href');
  assert.match(inviteLink, /\/invite\/[0-9a-f]{64}$/);
});

test('営業マンが招待リンクから登録するとダッシュボードに着く', async () => {
  const { page } = member;
  await page.goto(inviteLink);
  await page.waitForSelector(`input[name=name][value="${MEMBER.name}"]`);
  await page.selectOption('select[name=industry]', 'insurance');
  await page.fill('input[name=password]', MEMBER.password);
  await page.fill('input[name=confirm]', MEMBER.password);
  await page.click('button[type=submit]');
  await page.waitForURL(url('/'));
  await page.waitForSelector(`text=${MEMBER.name}`);
});

test('使った招待リンクは2度は使えない', async () => {
  const res = await fetch(inviteLink);
  assert.equal(res.status, 410);
});

test('営業マンは /admin を開けない', async () => {
  const { page } = member;
  await page.goto(url('/admin'));
  assert.equal(new URL(page.url()).pathname, '/');
});

test('RECOVERY_KEY でコンサルのパスワードを付け直せる', async () => {
  assert.equal((await fetch(url('/recovery?key=wrong'))).status, 404);
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await page.goto(url('/recovery?key=recover-me'));
  await page.fill('input[name=email]', CONSULTANT.email);
  await page.fill('input[name=password]', 'consult-pass-2');
  await page.fill('input[name=confirm]', 'consult-pass-2');
  await page.click('button[type=submit]');
  await page.waitForURL(/\/login$/);
  await page.fill('input[name=email]', CONSULTANT.email);
  await page.fill('input[name=password]', 'consult-pass-2');
  await page.click('button[type=submit]');
  await page.waitForURL(/\/admin$/);
  await ctx.close();
  // 元のコンサルのタブは再ログインが必要になる
  const { page: cpage } = consultant;
  await cpage.goto(url('/admin'));
  await cpage.waitForURL(/\/login$/);
  await cpage.fill('input[name=email]', CONSULTANT.email);
  await cpage.fill('input[name=password]', 'consult-pass-2');
  await cpage.click('button[type=submit]');
  await cpage.waitForURL(/\/admin$/);
});

test('ログに例外が出ていない', () => {
  assert.doesNotMatch(server.log(), /Uncaught|\[ERROR\]/);
});
