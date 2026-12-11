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
  page.setDefaultTimeout(10000);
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

// ---------- 見込み客 ----------

// Playwright のコンテキストの Cookie を fetch 用の文字列にする
async function cookieHeader(holder) {
  const cookies = await holder.ctx.cookies(server.http);
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

async function postForm(holder, path, params) {
  return fetch(url(path), {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: await cookieHeader(holder), origin: server.http, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
}

// data-confirm 付きのボタン(確認ダイアログが出る)を押して進む
async function clickConfirm(page, selector) {
  page.once('dialog', (d) => d.accept());
  await page.click(selector);
}

let customerId;

test('見込み客を追加すると詳細に着き、一覧に出る', async () => {
  const { page } = member;
  await page.goto(url('/customers/new'));
  await page.fill('input[name=name]', 'テスト 太郎');
  await page.fill('input[name=company]', '株式会社テスト');
  await page.fill('input[name=met_at]', '2026-12-01');
  await page.check('input[name=is_target]');
  await page.click('form.customer-form button[type=submit]');
  await page.waitForURL(/\/customers\/\d+$/);
  customerId = Number(page.url().match(/(\d+)$/)[1]);
  await page.waitForSelector('.flash');
  assert.equal(await page.inputValue('input[name=met_at]'), '2026-12-01');
  assert.equal(await page.isChecked('input[name=is_target]'), true);
  await page.goto(url('/customers'));
  await page.waitForSelector('text=テスト 太郎');
  await page.waitForSelector('.tag.target');
});

test('名前が空、または日付が読めないと登録せず理由を出す', async () => {
  const r1 = await postForm(member, '/customers', { name: '', met_at: '2026-12-01' });
  assert.equal(r1.status, 400);
  assert.match(await r1.text(), /名前を入れてください/);
  // type=date の欄はブラウザからは不正な形式を送れないので、サーバー側の検証は直接 POST で確かめる
  const r2 = await postForm(member, '/customers', { name: 'X', met_at: 'abc' });
  assert.equal(r2.status, 400);
  assert.match(await r2.text(), /出会った日「abc」が日付として読めません/);
  // 年なしの日付は今年として受け付ける
  const r3 = await postForm(member, '/customers', { name: '年なし', met_at: '12/3' });
  assert.equal(r3.status, 303);
  const { page } = member;
  await page.goto(server.http + r3.headers.get('location'));
  assert.equal(await page.inputValue('input[name=met_at]'), '2026-12-03');
});

test('ワンタップで「アプローチ予定」→「アプローチ実施」にできる', async () => {
  const { page } = member;
  await page.goto(url(`/customers/${customerId}`));
  // 予定なしのときに「0」が文字として出ない(数値の && で起きる JSX の落とし穴)
  assert.doesNotMatch(await page.innerHTML('form.quick-form'), />\s*0\s*</);
  await page.click('button[name=action][value=plan]');
  await page.waitForSelector('.tag.approach_planned');
  await page.click('button[name=action][value=approach]');
  await page.waitForSelector('.tag.approach');
  assert.equal(await page.inputValue('input[name=approach_at]'), '2026-12-10');
});

test('編集して保存できる', async () => {
  const { page } = member;
  await page.goto(url(`/customers/${customerId}`));
  await page.fill('input[name=next_action]', '来週電話する');
  await page.fill('textarea[name=memo]', '紹介で会った');
  await page.click('form.customer-form button[type=submit]');
  await page.waitForSelector('.flash');
  assert.equal(await page.inputValue('input[name=next_action]'), '来週電話する');
  await page.goto(url('/customers'));
  await page.waitForSelector('text=来週電話する');
});

test('検索とステージ絞り込み', async () => {
  const { page } = member;
  await page.goto(url('/customers?q=テスト'));
  await page.waitForSelector('text=テスト 太郎');
  await page.goto(url('/customers?q=いない人'));
  await page.waitForSelector('text=該当する見込み客がいません');
  await page.goto(url('/customers?stage=approach'));
  await page.waitForSelector('text=テスト 太郎');
  await page.goto(url('/customers?stage=meeting'));
  await page.waitForSelector('text=該当する見込み客がいません');
});

test('アーカイブすると一覧から消え、アーカイブ一覧に出る', async () => {
  const { page } = member;
  await page.goto(url('/customers/new'));
  await page.fill('input[name=name]', '消す人');
  await page.click('form.customer-form button[type=submit]');
  await page.waitForURL(/\/customers\/\d+$/);
  await clickConfirm(page, 'form.archive-form button[type=submit]');
  await page.waitForURL(/\/customers$/);
  await page.waitForSelector('.flash');
  assert.equal(await page.locator('.list').locator('text=消す人').count(), 0);
  await page.goto(url('/customers?archived=1'));
  await page.waitForSelector('.list >> text=消す人');
});

test('他人の見込み客は URL を直打ちしても 404', async () => {
  // 2人目の営業マンを招待して登録する
  const { page: cpage } = consultant;
  await cpage.goto(url('/admin/invites'));
  await cpage.fill('input[name=email]', 'member2@example.com');
  await cpage.fill('input[name=name]', '二人目');
  await cpage.click('form[action="/admin/invites"] button[type=submit]');
  const link = await (await cpage.waitForSelector('.notice a')).getAttribute('href');
  const other = {};
  const page = await newPage(other);
  await page.goto(link);
  await page.fill('input[name=password]', 'second-pass-1');
  await page.fill('input[name=confirm]', 'second-pass-1');
  await page.click('button[type=submit]');
  await page.waitForURL(url('/'));
  const res = await page.goto(url(`/customers/${customerId}`));
  assert.equal(res.status(), 404);
  assert.equal(await page.locator('text=テスト 太郎').count(), 0);
  const quick = await postForm(other, `/customers/${customerId}/quick`, { action: 'meeting' });
  assert.equal(quick.status, 404);
  await other.ctx.close();
});

// ---------- 活動・やること・目標・設定 ----------

test('活動を2件記録すると月の件数が2になり、削除できる', async () => {
  const { page } = member;
  await page.goto(url('/activities'));
  await page.fill('input[name=date]', '2026-12-02');
  await page.fill('input[name=label]', '飲み会');
  await page.fill('input[name=note]', '紹介者Aと');
  await page.click('form[action="/activities"] button[type=submit]');
  await page.waitForSelector('.flash');
  await page.fill('input[name=date]', '2026-12-04');
  await page.fill('input[name=label]', '交流会');
  await page.click('form[action="/activities"] button[type=submit]');
  await page.waitForSelector('text=2件');
  // 前月には出ない
  await page.goto(url('/activities?month=2026-11'));
  await page.waitForSelector('text=0件');
  await page.goto(url('/activities'));
  await clickConfirm(page, '.list li:first-child form button');
  await page.waitForSelector('text=1件');
});

test('やることを追加して完了にできる', async () => {
  const { page } = member;
  await page.goto(url('/tasks'));
  await page.fill('input[name=title]', 'ターゲット5人にアポ打診');
  await page.fill('input[name=due_date]', '2026-12-05');
  await page.click('form[action="/tasks"] button[type=submit]');
  await page.waitForSelector('text=期限切れ');
  await page.fill('input[name=title]', '紹介者に連絡');
  await page.click('form[action="/tasks"] button[type=submit]');
  await page.waitForSelector('text=未完了 2件');
  await page.click('.list li:first-child form[action$="/toggle"] button');
  await page.waitForSelector('text=未完了 1件');
  await page.waitForSelector('text=完了 1件');
});

test('目標を保存して再表示でき、前月コピーもできる', async () => {
  const { page } = member;
  await page.goto(url('/targets?month=2026-12'));
  await page.fill('input[name=t_activity]', '8');
  await page.fill('input[name=t_list]', '40');
  await page.fill('input[name=t_target]', '15');
  await page.fill('input[name=t_approach]', '9');
  await page.fill('input[name=t_meeting]', '5');
  await page.fill('input[name=t_close]', '3');
  await page.click('form[action="/targets"] button[type=submit]');
  await page.waitForSelector('.flash');
  assert.equal(await page.inputValue('input[name=t_list]'), '40');
  await page.goto(url('/targets?month=2027-01'));
  assert.equal(await page.inputValue('input[name=t_list]'), '');
  await page.click('form[action="/targets/copy"] button');
  await page.waitForSelector('.flash');
  assert.equal(await page.inputValue('input[name=t_list]'), '40');
  assert.equal(await page.inputValue('input[name=t_close]'), '3');
});

test('設定で不動産にするとラベルが契約・決済に変わり、パスワードも変えられる', async () => {
  const { page } = member;
  await page.goto(url('/settings'));
  await page.selectOption('select[name=industry]', 'realestate');
  await page.click('form[action="/settings"] button[type=submit]');
  await page.waitForSelector('.flash');
  assert.equal(await page.inputValue('input[name=label_close]'), '契約');
  assert.equal(await page.inputValue('input[name=label_close2]'), '決済');
  await page.goto(url('/customers/new'));
  await page.waitForSelector('text=契約日');
  // 名前だけ変える(業種は同じなのでラベルは保たれる)
  await page.goto(url('/settings'));
  await page.fill('input[name=label_approach]', 'AP');
  await page.click('form[action="/settings"] button[type=submit]');
  await page.waitForSelector('.flash');
  assert.equal(await page.inputValue('input[name=label_approach]'), 'AP');
  assert.equal(await page.inputValue('input[name=label_close]'), '契約');
  // パスワード変更
  await page.fill('input[name=current]', 'wrong');
  await page.fill('input[name=password]', 'member-pass-2');
  await page.fill('input[name=confirm]', 'member-pass-2');
  await page.click('form[action="/settings/password"] button[type=submit]');
  await page.waitForSelector('.error');
  await page.fill('input[name=current]', MEMBER.password);
  await page.fill('input[name=password]', 'member-pass-2');
  await page.fill('input[name=confirm]', 'member-pass-2');
  await page.click('form[action="/settings/password"] button[type=submit]');
  await page.waitForSelector('.flash');
  MEMBER.password = 'member-pass-2';
  // 新しいパスワードで入り直せる
  await page.click('form[action="/logout"] button');
  await page.waitForURL(/\/login$/);
  await page.fill('input[name=email]', MEMBER.email);
  await page.fill('input[name=password]', MEMBER.password);
  await page.click('button[type=submit]');
  await page.waitForURL(url('/'));
});

test('設定で「その他」にすると2段階目の契約は自動で外れ、名前のない項目が画面に出ない', async () => {
  const { page } = member;
  await page.goto(url('/settings'));
  await page.selectOption('select[name=industry]', 'other');
  await page.click('form[action="/settings"] button[type=submit]');
  await page.waitForSelector('.flash');
  assert.equal(await page.isChecked('input[name=use_close2]'), false);
  await page.goto(url('/'));
  await page.waitForSelector('.headline');
  assert.equal(await page.locator('.kpi-card[data-key=close2]').count(), 0);
  await page.goto(url('/customers/new'));
  assert.equal(await page.getByText('日', { exact: true }).count(), 0);
  // 不動産に戻し、2段階目(決済)も使う
  await page.goto(url('/settings'));
  await page.selectOption('select[name=industry]', 'realestate');
  await page.check('input[name=use_close2]');
  await page.click('form[action="/settings"] button[type=submit]');
  await page.waitForSelector('.flash');
  assert.equal(await page.isChecked('input[name=use_close2]'), true);
  assert.equal(await page.inputValue('input[name=label_close2]'), '決済');
});

// ---------- ダッシュボード ----------

test('ダッシュボードに残り・今やる順・アドバイス・やることが出る', async () => {
  const { page } = member;
  await page.goto(url('/'));
  await page.waitForSelector('.headline');
  // 活動 1/8、リスト 2/40、ターゲット 1/15、AP 実施1/9、商談 0/5、契約 0/3
  assert.match(await page.textContent('.headline'), /^【最優先】活動/);
  const text = async (sel) => (await page.textContent(sel)).trim();
  assert.equal(await text('.kpi-card[data-key=list] .v.gap'), '-38');
  assert.equal(await text('.kpi-card[data-key=list] .order'), '2');
  assert.equal(await text('.kpi-card[data-key=target] .v.gap'), '-14');
  assert.equal(await text('.kpi-card[data-key=approach] .v.actual'), '実施1、予定0');
  assert.equal(await text('.kpi-card[data-key=approach] .v.gap'), '-8');
  assert.equal(await text('.kpi-card[data-key=meeting] .v.rate'), '0%');
  assert.ok((await page.locator('.kpi-card.red').count()) >= 1);
  await page.waitForSelector('text=経過 10日');
  await page.waitForSelector('text=紹介者に連絡');
  // 月を前に送る
  await page.click('.monthnav a:first-child');
  await page.waitForSelector('text=2026年11月');
  assert.match(page.url(), /month=2026-11/);
  assert.equal(await text('.kpi-card[data-key=list] .v.actual'), '0');
});

// ---------- コンサル画面 ----------

let memberId;

test('営業マン一覧に達成状況と遅れが出る', async () => {
  const { page } = consultant;
  await page.goto(url('/admin'));
  const link = await page.waitForSelector(`.members a[href^="/admin/members/"]:has-text("${MEMBER.name}")`);
  memberId = Number((await link.getAttribute('href')).match(/(\d+)$/)[1]);
  // 今やる順1は活動(1/8 → 1/10)、目安 3 → 遅れ 2
  const row = page.locator(`.members tr[data-member="${memberId}"]`);
  assert.equal((await row.locator('.lag').textContent()).trim(), '2');
  assert.match(await row.textContent(), /活動/);
  assert.match(await row.textContent(), /未確認/);
});

test('営業マンの詳細に要約とダッシュボードが出て、「確認済み」で最終確認が今日になる', async () => {
  const { page } = consultant;
  await page.goto(url(`/admin/members/${memberId}`));
  await page.waitForSelector('.summary');
  const summary = await page.textContent('.summary');
  assert.match(summary, /テスト 太郎/);
  assert.match(summary, /年なし/);
  assert.match(summary, /止まっている見込み客はいません/);
  await page.waitForSelector('.headline');
  assert.equal((await page.textContent('.kpi-card[data-key=list] .v.gap')).trim(), '-38');
  await page.waitForSelector('.customers >> text=テスト 太郎');
  await page.click('form[action$="/reviewed"] button');
  await page.waitForSelector('.flash');
  await page.waitForSelector('text=最終確認 12/10');
  await page.goto(url('/admin'));
  const row = page.locator(`.members tr[data-member="${memberId}"]`);
  assert.doesNotMatch(await row.textContent(), /未確認/);
});

test('CSV を書き出せる', async () => {
  const res = await fetch(url(`/admin/members/${memberId}/export.csv`), { headers: { cookie: await cookieHeader(consultant) } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // UTF-8 の BOM(Excel で文字化けしないため)
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const body = new TextDecoder().decode(bytes);
  assert.match(body, /^名前,紹介者,会社名/);
  assert.match(body, /テスト 太郎/);
  // 営業マン本人も自分の分を書き出せる
  const mine = await fetch(url('/customers/export.csv'), { headers: { cookie: await cookieHeader(member) } });
  assert.equal(mine.status, 200);
  assert.match(await mine.text(), /テスト 太郎/);
});

test('利用停止にすると営業マンは次の操作でログイン画面に戻り、解除で入れる', async () => {
  const { page } = consultant;
  await page.goto(url(`/admin/members/${memberId}`));
  await clickConfirm(page, 'form[action$="/disable"] button');
  await page.waitForSelector('.flash');
  await page.waitForSelector('text=利用停止中');
  const { page: mpage } = member;
  await mpage.goto(url('/customers'));
  await mpage.waitForURL(/\/login$/);
  await mpage.fill('input[name=email]', MEMBER.email);
  await mpage.fill('input[name=password]', MEMBER.password);
  await mpage.click('button[type=submit]');
  await mpage.waitForSelector('text=利用停止中');
  // 解除
  await clickConfirm(page, 'form[action$="/disable"] button');
  await page.waitForSelector('.flash');
  await mpage.goto(url('/login'));
  await mpage.fill('input[name=email]', MEMBER.email);
  await mpage.fill('input[name=password]', MEMBER.password);
  await mpage.click('button[type=submit]');
  await mpage.waitForURL(url('/'));
});

test('パスワード再設定リンクを発行すると営業マンが新しいパスワードを決められる', async () => {
  const { page } = consultant;
  await page.goto(url(`/admin/members/${memberId}`));
  await clickConfirm(page, 'form[action$="/reset"] button');
  const link = await (await page.waitForSelector('.notice a')).getAttribute('href');
  assert.match(link, /\/invite\/[0-9a-f]{64}$/);
  const other = {};
  const rpage = await newPage(other);
  await rpage.goto(link);
  await rpage.waitForSelector('text=パスワードの再設定');
  await rpage.fill('input[name=password]', 'member-pass-3');
  await rpage.fill('input[name=confirm]', 'member-pass-3');
  await rpage.click('button[type=submit]');
  await rpage.waitForURL(url('/'));
  await other.ctx.close();
  MEMBER.password = 'member-pass-3';
  // 元のタブは入り直す
  const { page: mpage } = member;
  await mpage.goto(url('/'));
  await mpage.waitForURL(/\/login$/);
  await mpage.fill('input[name=email]', MEMBER.email);
  await mpage.fill('input[name=password]', MEMBER.password);
  await mpage.click('button[type=submit]');
  await mpage.waitForURL(url('/'));
});

// ---------- CSV 取り込み ----------

async function postCsv(holder, path, csvText, filename = 'list.csv') {
  const form = new FormData();
  form.append('file', new Blob([csvText], { type: 'text/csv' }), filename);
  return fetch(url(path), { method: 'POST', redirect: 'manual', headers: { cookie: await cookieHeader(holder), origin: server.http }, body: form });
}

test('書き出した CSV を読み込ませると、確認のあと件数が倍になる', async () => {
  const exported = await (await fetch(url('/customers/export.csv'), { headers: { cookie: await cookieHeader(member) } })).text();
  const before = exported.trim().split('\n').length - 1;
  assert.ok(before >= 2);
  // 1回目: プレビュー(まだ登録しない)
  const preview = await postCsv(member, '/customers/import', exported);
  assert.equal(preview.status, 200);
  const html = await preview.text();
  assert.match(html, new RegExp(`${before}件を取り込みます`));
  assert.match(html, /テスト 太郎/);
  assert.match(html, /name="confirm" value="1"/);
  const after1 = await (await fetch(url('/customers/export.csv'), { headers: { cookie: await cookieHeader(member) } })).text();
  assert.equal(after1.trim().split('\n').length - 1, before);
  // 2回目: 確認して登録(画面の hidden と同じ内容を送る)
  const confirmed = await postForm(member, '/customers/import', { text: exported, confirm: '1' });
  assert.equal(confirmed.status, 303);
  const after2 = await (await fetch(url('/customers/export.csv'), { headers: { cookie: await cookieHeader(member) } })).text();
  assert.equal(after2.trim().split('\n').length - 1, before * 2);
});

test('「名前」の見出しがない CSV や 2MB 超のファイルは取り込まない', async () => {
  const bad = await postCsv(member, '/customers/import', '氏名X,会社名\n山田,A\n');
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /見出し「名前」が見つかりません/);
  const big = await postCsv(member, '/customers/import', '名前\n' + 'あ'.repeat(2 * 1024 * 1024 + 10));
  assert.equal(big.status, 400);
  assert.match(await big.text(), /2MB/);
  const empty = await postForm(member, '/customers/import', {});
  assert.equal(empty.status, 400);
  assert.match(await empty.text(), /ファイルを選んでください/);
});

test('コンサルは営業マンの詳細から CSV を取り込める', async () => {
  const { page } = consultant;
  await page.goto(url(`/admin/members/${memberId}/import`));
  await page.waitForSelector('text=CSV取り込み');
  const res = await postForm(consultant, `/admin/members/${memberId}/import`, { text: '名前,会社名,出会った日\n山本 花子,株式会社B,12/9\n', confirm: '1' });
  assert.equal(res.status, 303);
  await page.goto(url(`/admin/members/${memberId}`));
  await page.waitForSelector('.customers >> text=山本 花子');
});

test('ログに例外が出ていない', () => {
  assert.doesNotMatch(server.log(), /Uncaught|\[ERROR\]/);
});
