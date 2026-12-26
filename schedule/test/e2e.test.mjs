// 画面のテスト(Playwright)。にせものの Google 環境の上で、作成 → 文面 → 相手が選ぶ → 確定 までを実際に操作する。
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startDevServer, startFakeGoogle, SITE_HOST, GOOGLE_HOSTS } from './dev-server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const jst = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);
const NOW = jst(2026, 12, 22, 9);
const T = 8000;
let browser, srv, errors, contexts, google;

before(async () => {
  // 「Google の外に置いた相手用ページ」と「Google」のにせもの。ブラウザには、その名前をにせものに向けさせる
  google = await startFakeGoogle(() => srv.app);
  const map = [SITE_HOST, ...GOOGLE_HOSTS].map((h) => `MAP ${h} 127.0.0.1:${google.port}`).join(', ');
  browser = await chromium.launch({ args: ['--host-resolver-rules=' + map, '--proxy-server=direct://'] });
});
after(async () => { await browser?.close(); await google?.close(); });
beforeEach(async () => { srv = await startDevServer({ now: NOW }); errors = []; contexts = []; google.reset(); });
afterEach(async () => {
  const seen = errors.slice(); // ページを閉じるときに途中の通信が切れて出るエラーは、数えない
  await Promise.all(contexts.map((c) => c.close().catch(() => {})));
  await srv?.close();
  assert.deepEqual(seen, [], 'ページでエラーが出ていないこと');
});

async function open(url, viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport, ignoreHTTPSErrors: true });
  contexts.push(context);
  context.setDefaultTimeout(T);
  // Google にログインしている人のつもり(このCookieが Google あての通信に付いていないことを確かめる)
  await context.addCookies(GOOGLE_HOSTS.map((h) => ({ name: 'SID', value: 'logged-in', url: 'https://' + h + '/', sameSite: 'None', secure: true })));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  return page;
}

/** 初回設定(ウェブアプリのURLを貼り付ける)を済ませて、管理ページを開く。 */
async function openAdmin(viewport) {
  const first = await open(srv.url, viewport);
  await first.locator('#first-url').fill(srv.url);
  await first.locator('#first-set').click();
  await first.locator('#open-admin').waitFor({ state: 'visible' });
  const adminUrl = await first.locator('#open-admin').getAttribute('href');
  await first.context().close();
  const page = await open(adminUrl, viewport);
  await page.locator('#create').waitFor();
  await page.locator('.range-row').first().waitFor();
  return page;
}

/** 1行目の日時を入れて作成し、共有URLを返す。 */
async function createPoll(page, { title = 'お打ち合わせ', date = '2026-12-24', from = '10:00', to = '13:00', mode } = {}) {
  await page.locator('#f-title').fill(title);
  const row = page.locator('.range-row').first();
  await row.locator('.r-date').fill(date);
  await row.locator('.r-from').selectOption(from);
  await row.locator('.r-to').selectOption(to);
  if (mode) await page.locator(`input[name="mode"][value="${mode}"]`).check();
  const before = await page.locator('#share-url').inputValue(); // 同じページで2件目を作るときは、前のURLが出たまま
  await page.locator('#create').click();
  await page.waitForFunction((old) => { const v = document.getElementById('share-url').value; return !!v && v !== old; }, before);
  await page.locator('#result').waitFor({ state: 'visible' });
  return page.locator('#share-url').inputValue();
}

test('初回: ウェブアプリのURLを貼り付けると「管理ページを開く」が出る。押すと鍵つきのURLに移り、開き直しても使える', async () => {
  const first = await open(srv.url);
  await first.locator('#first-run').waitFor({ state: 'visible' });
  assert.equal(await first.locator('#create').isVisible(), false); // 鍵つきのURLに移るまでは作らせない
  assert.equal(await first.locator('#open-admin').isVisible(), false); // URLを貼り付けるまで、ボタンは出さない(Googleが返すURLを当てにしない)
  assert.equal(await first.locator('#first-url').inputValue(), '');

  await first.locator('#first-url').fill('https://script.google.com/macros/s/abc/dev'); // 違うURLを貼った
  await first.locator('#first-set').click();
  await first.locator('#first-error').waitFor({ state: 'visible' });
  assert.ok((await first.locator('#first-error').textContent()).includes('/exec'));
  assert.equal(await first.locator('#open-admin').isVisible(), false);

  await first.locator('#first-url').fill(srv.url + '?x=1');
  await first.locator('#first-set').click();
  await first.locator('#open-admin').waitFor({ state: 'visible' });
  assert.equal(await first.locator('#first-error').isVisible(), false);
  const adminUrl = await first.locator('#open-admin').getAttribute('href');
  assert.ok(adminUrl.startsWith(srv.url + '?admin='), adminUrl);
  assert.match(adminUrl, /\/exec\?admin=[0-9a-f]{64}$/);

  await first.reload(); // ボタンを押す前に開き直しても(閉じてしまっても)、続きから進められる
  await first.locator('#open-admin').waitFor({ state: 'visible' });
  assert.equal(await first.locator('#open-admin').getAttribute('href'), adminUrl);
  // それでも開けないときのために、「URLのうしろに付ける文字」も用意しておく
  await first.locator('#first-help > summary').click();
  assert.equal(await first.locator('#admin-url').inputValue(), adminUrl);
  assert.equal(await first.locator('#admin-suffix').inputValue(), adminUrl.slice(adminUrl.indexOf('?')));

  await first.locator('#open-admin').click();
  await first.waitForURL(adminUrl);
  await first.locator('#create').waitFor({ state: 'visible' });
  assert.equal(await first.locator('#first-run').isVisible(), false);
  assert.equal(await first.locator('#base-warn').isVisible(), false);
  await first.reload();
  await first.locator('#create').waitFor({ state: 'visible' });
  const stranger = await open(srv.url); // 鍵なしで開いた人には管理ページを見せない
  assert.equal(await stranger.locator('#create').count(), 0);
});

test('通し: 作成すると文面とURLが出て、相手が日時を選ぶとカレンダーに入り、管理ページに確定と出る', async () => {
  srv.app.addEvent({ title: '既存の予定', s: jst(2026, 12, 24, 10, 30), e: jst(2026, 12, 24, 11) });
  const admin = await openAdmin();
  const shareUrl = await createPoll(admin);
  assert.match(shareUrl, /\/exec\?id=[0-9a-f]{16}$/);
  const message = await admin.locator('#message').inputValue();
  assert.ok(message.includes('・12月24日(木) 11:00〜13:00'), message); // 既存の予定(10:30〜11:00)を避けた時間帯
  assert.ok(message.includes(shareUrl));

  const guest = await open(shareUrl);
  await guest.locator('.time').first().waitFor();
  assert.equal(await guest.locator('#g-title').textContent(), 'お打ち合わせ');
  assert.deepEqual(await guest.locator('.time').allTextContents(), ['11:00', '11:30', '12:00']);
  assert.equal(await guest.locator('#g-submit').isDisabled(), true); // 日時を選ぶまで押せない
  await guest.locator('.time', { hasText: '11:30' }).click();
  await guest.locator('#g-name').fill('山田 太郎');
  await guest.locator('#g-company').fill('ABC株式会社');
  await guest.locator('#g-submit').click();
  await guest.locator('#done').waitFor({ state: 'visible' });
  assert.equal(await guest.locator('#done-when').textContent(), '12月24日(木) 11:30〜12:30');
  assert.match(await guest.locator('#done-gcal').getAttribute('href'), /^https:\/\/calendar\.google\.com\/calendar\/render\?/);
  assert.equal(await guest.locator('#done-mail').isVisible(), false); // メールアドレスを入れていないので、招待の話は出さない

  const made = srv.app.created();
  assert.equal(made.length, 1);
  assert.equal(made[0].title, 'お打ち合わせ(ABC株式会社 山田 太郎様)');
  assert.equal(made[0].s, jst(2026, 12, 24, 11, 30));

  await admin.reload();
  const card = admin.locator('.poll').first();
  await card.waitFor();
  assert.equal(await card.locator('.pill').textContent(), '確定');
  assert.ok((await card.textContent()).includes('12月24日(木) 11:30〜12:30'));
  assert.ok((await card.textContent()).includes('山田 太郎'));
  assert.equal(await card.locator('.booking-check').count(), 0);

  const late = await open(shareUrl); // 確定したあとに開いた人
  await late.locator('#closed').waitFor({ state: 'visible' });
  assert.equal(await late.locator('.time').count(), 0);
});

test('相手の画面: 名前を入れずに確定しようとすると、その場で教える(カレンダーには入れない)', async () => {
  const admin = await openAdmin();
  const guest = await open(await createPoll(admin));
  await guest.locator('.time').first().click();
  await guest.locator('#g-submit').click();
  await guest.locator('#g-error').waitFor({ state: 'visible' });
  assert.ok((await guest.locator('#g-error').textContent()).includes('お名前'));
  assert.equal(srv.app.created().length, 0);
});

test('相手の画面: 選んでいる間にその時刻が埋まったら、知らせて、残りの時刻を出し直す', async () => {
  const admin = await openAdmin();
  const guest = await open(await createPoll(admin));
  await guest.locator('.time', { hasText: '10:00' }).click();
  await guest.locator('#g-name').fill('山田 太郎');
  srv.app.addEvent({ title: '急に入った予定', s: jst(2026, 12, 24, 10), e: jst(2026, 12, 24, 12) });
  await guest.locator('#g-submit').click();
  await guest.locator('#g-error').waitFor({ state: 'visible' });
  await guest.locator('.time', { hasText: '12:00' }).waitFor();
  assert.deepEqual(await guest.locator('.time').allTextContents(), ['12:00']);
  assert.equal(await guest.locator('#g-name').inputValue(), '山田 太郎'); // 入れた名前は消さない
  assert.equal(srv.app.created().length, 0);
});

test('相手の画面: 通信に失敗したら、やり直せるように知らせる', async () => {
  const admin = await openAdmin();
  const guest = await open(await createPoll(admin));
  await guest.locator('.time').first().click();
  await guest.locator('#g-name').fill('山田 太郎');
  srv.setRpcFailure(true);
  await guest.locator('#g-submit').click();
  await guest.locator('#g-error').waitFor({ state: 'visible' });
  srv.setRpcFailure(false);
  await guest.locator('#g-submit').click(); // もう一度押せば通る
  await guest.locator('#done').waitFor({ state: 'visible' });
  assert.equal(srv.app.created().length, 1);
});

test('相手の画面(スマホ幅): 横にはみ出さず、時刻のボタンは指で押せる大きさ', async () => {
  const admin = await openAdmin();
  const guest = await open(await createPoll(admin, { title: 'とても長い件名のお打ち合わせ(第3回・来期の運用方針と体制について)', to: '18:00' }), { width: 360, height: 740 });
  await guest.locator('.time').first().waitFor();
  const overflow = await guest.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0);
  const box = await guest.locator('.time').first().boundingBox();
  assert.ok(box.height >= 44, `高さ ${box.height}`);
});

test('存在しないURL: 「見つかりません」と出る', async () => {
  await openAdmin(); // 初回設定を済ませる
  const page = await open(srv.url + '?id=0000000000000000');
  await page.locator('#closed').waitFor({ state: 'visible' });
  const stray = await open(srv.url + '?id=zzz');
  await stray.locator('#closed').waitFor({ state: 'visible' });
});

test('管理ページ: 日付を選ぶと、その日のカレンダーの予定が出る', async () => {
  srv.app.addEvent({ title: '撮影の立ち会い', s: jst(2026, 12, 24, 14), e: jst(2026, 12, 24, 15, 30) });
  const admin = await openAdmin();
  const row = admin.locator('.range-row').first();
  await row.locator('.r-date').fill('2026-12-24');
  await row.locator('.r-events', { hasText: '撮影の立ち会い' }).waitFor();
  assert.ok((await row.locator('.r-events').textContent()).includes('14:00〜15:30'));
});

test('管理ページ: 日時を足して2日ぶん作れる。行は消せる', async () => {
  const admin = await openAdmin();
  await admin.locator('#add-range').click();
  await admin.locator('#add-range').click();
  assert.equal(await admin.locator('.range-row').count(), 3);
  await admin.locator('.range-row').nth(2).locator('.r-del').click();
  assert.equal(await admin.locator('.range-row').count(), 2);
  const second = admin.locator('.range-row').nth(1);
  await second.locator('.r-date').fill('2026-12-25');
  await second.locator('.r-from').selectOption('15:00');
  await second.locator('.r-to').selectOption('16:00');
  await createPoll(admin);
  const message = await admin.locator('#message').inputValue();
  assert.ok(message.includes('・12月24日(木) 10:00〜13:00\n・12月25日(金) 15:00〜16:00'), message);
});

test('管理ページ: 入力がおかしいと理由が出て、作成されない', async () => {
  const admin = await openAdmin();
  await admin.locator('#f-title').fill('');
  await admin.locator('#create').click();
  await admin.locator('#form-error').waitFor({ state: 'visible' });
  assert.ok((await admin.locator('#form-error').textContent()).includes('件名'));
  assert.equal(await admin.locator('.poll').count(), 0);
});

test('管理ページ: 設定で名前を保存すると、文面の最後と相手の画面に出る', async () => {
  const admin = await openAdmin();
  await admin.locator('#settings > summary').click();
  await admin.locator('#s-name').fill('株式会社サンプル 上杉');
  await admin.locator('#s-save').click();
  await admin.locator('#s-status', { hasText: '保存しました' }).waitFor();
  const shareUrl = await createPoll(admin);
  assert.ok((await admin.locator('#message').inputValue()).trimEnd().endsWith('株式会社サンプル 上杉'));
  const guest = await open(shareUrl);
  await guest.locator('.time').first().waitFor();
  assert.ok((await guest.locator('#g-host').textContent()).includes('株式会社サンプル 上杉'));
});

test('管理ページ: 一覧から文面を出し直せる。削除は2回押して消える', async () => {
  const admin = await openAdmin();
  await createPoll(admin, { title: 'A社 お打ち合わせ' });
  await admin.reload();
  const card = admin.locator('.poll').first();
  await card.locator('.poll-message').click();
  await admin.locator('#result').waitFor({ state: 'visible' });
  assert.ok((await admin.locator('#message').inputValue()).includes('A社 お打ち合わせ'));
  await card.locator('.poll-delete').click();
  assert.equal(await admin.locator('.poll').count(), 1); // 1回目では消えない
  await card.locator('.poll-delete').click();
  await admin.locator('.poll').first().waitFor({ state: 'detached' });
  assert.equal(await admin.locator('.poll').count(), 0);
});

test('管理ページ(スマホ幅): 横にはみ出さない', async () => {
  const admin = await openAdmin({ width: 360, height: 740 });
  await createPoll(admin, { title: 'とても長い件名のお打ち合わせ(第3回・来期の運用方針と体制について)' });
  const overflow = await admin.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0);
});

test('管理ページ: 設定で、空きの確認に使うカレンダーと、予定を入れるカレンダーを選べる', async () => {
  srv.app.addCalendar({ id: 'work@group.calendar.google.com', name: '仕事', owned: true });
  srv.app.addCalendar({ id: 'colleague@example.com', name: '同僚', owned: false });
  srv.app.addEvent({ cal: 'colleague@example.com', title: '同僚の会議', s: jst(2026, 12, 24, 10), e: jst(2026, 12, 24, 12) });
  const admin = await openAdmin();
  await admin.locator('#settings > summary').click();
  const check = (id) => admin.locator(`#s-watch input[value="${id}"]`);
  assert.equal(await check('work@group.calendar.google.com').isChecked(), true); // 自分のカレンダーは、はじめから確認する
  assert.equal(await check('colleague@example.com').isChecked(), false); // 見ているだけのカレンダーは、はじめは確認しない
  assert.equal(await check('owner@example.com').isDisabled(), true); // 予定を入れるカレンダーは外せない
  assert.deepEqual(await admin.locator('#s-target option').allTextContents(), ['owner@example.com', '仕事']); // 書き込めないものは選べない

  await check('colleague@example.com').check();
  await admin.locator('#s-target').selectOption('work@group.calendar.google.com');
  await admin.locator('#s-save').click();
  await admin.locator('#s-status', { hasText: '保存しました' }).waitFor();
  assert.ok((await admin.locator('#owner').textContent()).includes('仕事'));

  const guest = await open(await createPoll(admin)); // 12/24 10:00〜13:00
  await guest.locator('.time').first().waitFor();
  assert.deepEqual(await guest.locator('.time').allTextContents(), ['12:00']); // 同僚の会議(10:00〜12:00)を避ける
  await guest.locator('.time').first().click();
  await guest.locator('#g-name').fill('山田 太郎');
  await guest.locator('#g-submit').click();
  await guest.locator('#done').waitFor({ state: 'visible' });
  assert.equal(srv.app.created()[0].cal, 'work@group.calendar.google.com');
});

test('管理ページ: 名前だけ保存したときは、カレンダーの設定を「はじめのまま」に保つ(あとで足した自分のカレンダーも確認の対象になる)', async () => {
  const admin = await openAdmin();
  await admin.locator('#settings > summary').click();
  await admin.locator('#s-name').fill('上杉');
  await admin.locator('#s-save').click();
  await admin.locator('#s-status', { hasText: '保存しました' }).waitFor();
  srv.app.addCalendar({ id: 'later@group.calendar.google.com', name: 'あとで作ったカレンダー', owned: true });
  srv.app.addEvent({ cal: 'later@group.calendar.google.com', title: '新しい予定', s: jst(2026, 12, 24, 10), e: jst(2026, 12, 24, 12) });
  const guest = await open(await createPoll(admin)); // 12/24 10:00〜13:00
  await guest.locator('.time').first().waitFor();
  assert.deepEqual(await guest.locator('.time').allTextContents(), ['12:00']);
});

test('相手の画面: メールアドレスを入れたら、招待メールを送ったかどうかを確定の画面で伝える', async () => {
  const admin = await openAdmin();
  const book = async (url, name) => {
    const guest = await open(url);
    await guest.locator('.time').first().click();
    await guest.locator('#g-name').fill(name);
    await guest.locator('#g-email').fill('taro@example.com');
    await guest.locator('#g-submit').click();
    await guest.locator('#done').waitFor({ state: 'visible' });
    return guest.locator('#done-mail').textContent();
  };
  assert.ok((await book(await createPoll(admin, { title: 'A社' }), '山田')).includes('招待メールをお送りしました'));
  srv.app.state.fail = { guests: true }; // 招待つきでは予定を作れない状態
  await admin.reload();
  await admin.locator('.range-row').first().waitFor();
  assert.ok((await book(await createPoll(admin, { title: 'B社', date: '2026-12-25' }), '佐藤')).includes('お送りできませんでした'));
  assert.equal(srv.app.created().length, 2);
});

test('相手の画面: カレンダーを確かめられないときは、時刻を出さずに知らせる', async () => {
  const admin = await openAdmin();
  const shareUrl = await createPoll(admin);
  srv.app.state.fail = { getEvents: true };
  const guest = await open(shareUrl);
  await guest.locator('#closed').waitFor({ state: 'visible' });
  assert.ok((await guest.locator('#closed-text').textContent()).includes('確認できません'));
  assert.equal(await guest.locator('.time').count(), 0);
});

test('管理ページ: 予定の番号を控えられなかった予約には、カレンダーを確かめるよう出す', async () => {
  const admin = await openAdmin();
  const shareUrl = await createPoll(admin);
  const id = new URL(shareUrl).searchParams.get('id');
  assert.equal(srv.app.run('apiGuestBook', { id, start: '2026-12-24T11:00', name: '山田 太郎' }).ok, true);
  for (const [k, v] of srv.app.state.props) if (k.startsWith('B_')) srv.app.state.props.set(k, JSON.stringify({ ...JSON.parse(v), eventId: '' }));
  await admin.reload();
  await admin.locator('.booking-check').waitFor();
  assert.ok((await admin.locator('.booking-check').textContent()).includes('カレンダー'));
});

test('管理ページ: カレンダーの一覧を読めなかったときは、カレンダーの設定を出さない(名前などは保存でき、カレンダーの設定は変えない)', async () => {
  srv.app.addCalendar({ id: 'work@group.calendar.google.com', name: '仕事', owned: true });
  srv.app.state.fail = { allCalendars: true };
  const admin = await openAdmin();
  await admin.locator('#settings > summary').click();
  await admin.locator('#s-cal-off').waitFor({ state: 'visible' });
  assert.equal(await admin.locator('#s-target').isVisible(), false);
  await admin.locator('#s-name').fill('上杉');
  await admin.locator('#s-save').click();
  await admin.locator('#s-status', { hasText: '保存しました' }).waitFor();
  const stored = JSON.parse(srv.app.state.props.get('SETTINGS'));
  assert.equal(stored.displayName, '上杉');
  assert.equal(stored.watch, null); // 「自分のカレンダーすべて」のまま
  assert.equal(stored.target, '');
});

test('管理ページ: ウェブアプリのURLをまだ覚えていないとき(前の版から入れ替えたときなど)は、貼り付けてもらうまで作成できない', async () => {
  const admin = await openAdmin();
  const stored = JSON.parse(srv.app.state.props.get('SETTINGS'));
  srv.app.state.props.set('SETTINGS', JSON.stringify({ ...stored, baseUrl: '' }));
  await admin.reload();
  await admin.locator('#base-warn').waitFor({ state: 'visible' });
  assert.equal(await admin.locator('#create').isDisabled(), true);
  await admin.locator('#base-url').fill('ちがう文字');
  await admin.locator('#base-set').click();
  await admin.locator('#base-error').waitFor({ state: 'visible' });
  await admin.locator('#base-url').fill(srv.url);
  await admin.locator('#base-set').click();
  await admin.locator('#base-warn').waitFor({ state: 'hidden' });
  assert.equal(await admin.locator('#create').isDisabled(), false);
  const shareUrl = await createPoll(admin);
  assert.ok(shareUrl.startsWith(srv.url + '?id='), shareUrl);
});

// ---------- 相手用ページ(Google の外に置いたページ) ----------
// 相手が Google に複数ログインしていると、Google のページ(…/exec)は開けないことがある。
// そこで、相手には Google の外に置いたページのURLを送り、そのページから Google へ「ログインなしの通信」をする。
const DEPLOY = 'AKfycbTESTdeploy_0123456789-abcdefghijklmnop';
const EXEC = 'https://script.google.com/macros/s/' + DEPLOY + '/exec';

/** 本物と同じ形のウェブアプリのURLを覚えさせて、管理ページを開く(相手に送るURLが、相手用ページのURLになる)。 */
async function openAdminReal(viewport) {
  const key = srv.app.open().boot.key;
  assert.equal(srv.app.run('apiAdmin', key, 'setBase', { url: EXEC }).ok, true);
  const page = await open(srv.url + '?admin=' + key, viewport);
  await page.locator('.range-row').first().waitFor();
  return page;
}
/** Google あての通信のうち、相手用ページが出したもの。 */
const apiCalls = () => google.log.filter((c) => c.path.endsWith('/exec'));

test('相手用ページ(Googleの外): 送られたURLを開くと日時が出て、選ぶとカレンダーに入る。Google へはログインの情報を送らない', async () => {
  srv.app.addEvent({ title: '既存の予定', s: jst(2026, 12, 24, 10, 30), e: jst(2026, 12, 24, 11) });
  const admin = await openAdminReal();
  const shareUrl = await createPoll(admin);
  assert.match(shareUrl, new RegExp('^' + google.siteUrl.replace(/[.]/g, '\\.') + '\\?d=' + DEPLOY + '&id=[0-9a-f]{16}$'));
  assert.ok((await admin.locator('#message').inputValue()).includes(shareUrl));

  const guest = await open(shareUrl);
  await guest.locator('.time').first().waitFor();
  assert.equal(await guest.title(), '日程調整');
  assert.equal(await guest.locator('#g-title').textContent(), 'お打ち合わせ');
  assert.deepEqual(await guest.locator('.time').allTextContents(), ['11:00', '11:30', '12:00']);
  await guest.locator('.time', { hasText: '11:30' }).click();
  await guest.locator('#g-name').fill('山田 太郎');
  await guest.locator('#g-email').fill('taro@example.com');
  await guest.locator('#g-memo').fill('よろしくお願いします。\n2名で伺います。');
  await guest.locator('#g-submit').click();
  await guest.locator('#done').waitFor({ state: 'visible' });
  assert.equal(await guest.locator('#done-when').textContent(), '12月24日(木) 11:30〜12:30');
  assert.ok((await guest.locator('#done-mail').textContent()).includes('招待メール'));

  const made = srv.app.created();
  assert.equal(made.length, 1);
  assert.equal(made[0].title, 'お打ち合わせ(山田 太郎様)');
  assert.equal(made[0].s, jst(2026, 12, 24, 11, 30));
  assert.ok(made[0].options.description.includes('2名で伺います。'));

  // Google あての通信: 読み込み(GET)と予約(POST)が1回ずつ。ログインの情報(Cookie)は付けず、事前の確認(OPTIONS)も起きない形で送る
  assert.deepEqual(apiCalls().map((c) => c.method), ['GET', 'POST']);
  assert.deepEqual(google.log.filter((c) => c.cookie).map((c) => c.host + ' ' + c.method), []);
  assert.match(apiCalls()[1].contentType, /^text\/plain/);

  const late = await open(shareUrl); // 確定したあとに開いた人
  await late.locator('#closed').waitFor({ state: 'visible' });
  assert.ok((await late.locator('#closed-text').textContent()).includes('確定'));
});

test('相手用ページ(Googleの外): URLに番号が無い・形がおかしいときは「見つかりません」と出し、Google へは何も送らない', async () => {
  for (const query of ['', '?id=0123456789abcdef', '?d=' + DEPLOY, '?d=' + DEPLOY + '&id=zzz', '?d=a/b&id=0123456789abcdef', '?d=' + encodeURIComponent('x/../../y') + '&id=0123456789abcdef']) {
    const page = await open(google.siteUrl + query);
    await page.locator('#closed').waitFor({ state: 'visible' });
    assert.ok((await page.locator('#closed-text').textContent()).includes('見つかりません'), query);
  }
  assert.deepEqual(google.log, []);
  const unknown = await open(google.siteUrl + '?d=' + DEPLOY + '&id=0123456789abcdef'); // 形は正しいが、存在しない番号
  await unknown.locator('#closed').waitFor({ state: 'visible' });
  assert.ok((await unknown.locator('#closed-text').textContent()).includes('見つかりません'));
});

test('相手用ページ(Googleの外): Google と通信できないときは知らせる。予約の途中で切れても、押し直せば1件だけ入る', async () => {
  const admin = await openAdminReal();
  const shareUrl = await createPoll(admin);
  google.setDown(true);
  const blocked = await open(shareUrl);
  await blocked.locator('#closed').waitFor({ state: 'visible' });
  assert.ok((await blocked.locator('#closed-text').textContent()).includes('確認できません'));
  google.setDown(false);

  const guest = await open(shareUrl);
  await guest.locator('.time').first().click();
  await guest.locator('#g-name').fill('山田 太郎');
  google.setDown(true);
  await guest.locator('#g-submit').click();
  await guest.locator('#g-error').waitFor({ state: 'visible' });
  assert.ok((await guest.locator('#g-error').textContent()).includes('通信に失敗'));
  google.setDown(false);
  await guest.locator('#g-submit').click();
  await guest.locator('#done').waitFor({ state: 'visible' });
  assert.equal(srv.app.created().length, 1);
  errors.length = 0; // 通信を止めたぶんのエラーは、ブラウザの記録に出てよい
});

test('相手用ページ(Googleの外・スマホ幅): 縮んで表示されず、横にはみ出さない', async () => {
  const admin = await openAdminReal();
  const shareUrl = await createPoll(admin, { title: 'とても長い件名のお打ち合わせ(第3回・来期の運用方針と体制について)', to: '18:00' });
  const guest = await open(shareUrl, { width: 360, height: 740 });
  await guest.locator('.time').first().waitFor();
  assert.equal(await guest.evaluate(() => window.innerWidth), 360); // 画面の幅に合わせる指定(viewport)が効いている
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  const box = await guest.locator('.time').first().boundingBox();
  assert.ok(box.height >= 44, `高さ ${box.height}`);
});

test('管理ページ: 設定に相手用ページのURLが出る。空にして保存すると、相手に送るURLが Google のページのURLに戻る', async () => {
  const admin = await openAdminReal();
  const first = await createPoll(admin);
  assert.ok(first.startsWith(google.siteUrl + '?d='), first);
  await admin.locator('#settings > summary').click();
  await admin.locator('#s-urls > summary').click();
  assert.equal(await admin.locator('#s-guest').inputValue(), google.siteUrl);
  await admin.locator('#s-guest').fill('http://example.com/'); // https でないURLは受け付けない
  await admin.locator('#s-save').click();
  await admin.locator('#s-status', { hasText: 'https://' }).waitFor();
  await admin.locator('#s-guest').fill('');
  await admin.locator('#s-save').click();
  await admin.locator('#s-status', { hasText: '保存しました' }).waitFor();
  // 一覧に出ているURLも、その場で新しいものに変わる
  await admin.locator('.poll').first().waitFor();
  const second = await createPoll(admin, { title: '2件目' });
  assert.match(second, new RegExp('^' + EXEC.replace(/[.]/g, '\\.') + '\\?id=[0-9a-f]{16}$'));
  await admin.reload();
  await admin.locator('.range-row').first().waitFor();
  await admin.locator('#settings > summary').click();
  await admin.locator('#s-urls > summary').click();
  assert.equal(await admin.locator('#s-guest').inputValue(), '');
});

// ---------- 管理ページ(Google の外に置いたページ) ----------
// 持ち主が Google に複数ログインしていると、Google のページ(…/exec)は開けないことがある。
// そこで管理ページも Google の外に置き、Google へは「ログインなしの通信」だけをする。Google のページは一度も開かない。
const ADMIN_SITE = () => google.siteUrl + 'admin.html';
const HASH_RE = new RegExp('#d=' + DEPLOY + '&k=[0-9a-f]{64}$');

test('管理ページ(Googleの外): ウェブアプリのURLを貼り付けるだけで使い始められる。次からは同じページを開くだけ。Google へはログインの情報を送らない', async () => {
  const page = await open(ADMIN_SITE(), { width: 1100, height: 900 });
  await page.locator('#connect').waitFor({ state: 'visible' });
  assert.equal(await page.title(), '日程調整(管理ページ)');
  assert.equal(await page.locator('#create').isVisible(), false);
  assert.deepEqual(google.log, []); // 貼り付けてもらうまで、Google へは何も送らない

  await page.locator('#connect-url').fill('https://example.com/exec'); // 違うURLを貼った
  await page.locator('#connect-set').click();
  await page.locator('#connect-error').waitFor({ state: 'visible' });
  assert.ok((await page.locator('#connect-error').textContent()).includes('/exec'));
  assert.deepEqual(google.log, []);

  await page.locator('#connect-url').fill(EXEC.replace('/macros/', '/macros/u/1/') + '?x=1'); // 複数ログインのときのURLでもよい
  await page.locator('#connect-set').click();
  await page.locator('.range-row').first().waitFor();
  assert.equal(await page.locator('#connect').isVisible(), false);
  assert.equal(await page.locator('#base-warn').isVisible(), false); // ウェブアプリのURLは、ページが自分で覚えさせる
  assert.equal(await page.locator('#keep-note').isVisible(), true); // 「ブックマークしてください」
  assert.match(page.url(), HASH_RE);
  assert.ok(page.url().startsWith(ADMIN_SITE() + '#'), page.url());

  const shareUrl = await createPoll(page);
  assert.ok(shareUrl.startsWith(google.siteUrl + '?d=' + DEPLOY + '&id='), shareUrl);

  // Google あての通信は、すべて「ログインの情報なし・事前の確認が起きない形」。Google のページそのものは開いていない
  const calls = apiCalls();
  assert.ok(calls.length >= 3, String(calls.length));
  assert.deepEqual([...new Set(calls.map((c) => c.method))], ['POST']);
  assert.ok(calls.every((c) => /^text\/plain/.test(c.contentType)));
  assert.deepEqual(google.log.filter((c) => c.cookie).map((c) => c.host + ' ' + c.method), []);

  const bookmark = page.url();
  await page.reload(); // ブックマークから開き直したつもり
  await page.locator('.poll').first().waitFor();
  assert.equal(await page.locator('#keep-note').isVisible(), false);
  await page.goto(ADMIN_SITE()); // 鍵の付いていないURLでも、同じブラウザなら覚えている
  await page.locator('.poll').first().waitFor();
  assert.match(page.url(), HASH_RE);

  const other = await open(bookmark); // ブックマークのURLなら、ほかのブラウザ(スマホなど)でも開ける
  await other.locator('.poll').first().waitFor();
  const stranger = await open(ADMIN_SITE() + '?d=' + DEPLOY); // 鍵を知らない人は、もう入れない
  await stranger.locator('#fatal').waitFor({ state: 'visible' });
  assert.ok((await stranger.locator('#fatal-text').textContent()).includes('ブックマーク'));
  assert.equal(await stranger.locator('#create').isVisible(), false);
  assert.equal(stranger.url().includes('k='), false);
});

test('管理ページ(Googleの外): 番号つきのURL(?d=…)で開けば、貼り付けもいらない。作った日程調整は相手用ページで予約でき、確定と出る', async () => {
  const page = await open(ADMIN_SITE() + '?d=' + DEPLOY, { width: 1100, height: 900 });
  await page.locator('.range-row').first().waitFor();
  assert.equal(await page.locator('#connect').isVisible(), false);
  assert.match(page.url(), HASH_RE);
  assert.equal(page.url().includes('?'), false); // 鍵つきの形にまとめ直す
  const shareUrl = await createPoll(page);
  const guest = await open(shareUrl);
  await guest.locator('.time').first().click();
  await guest.locator('#g-name').fill('山田 太郎');
  await guest.locator('#g-submit').click();
  await guest.locator('#done').waitFor({ state: 'visible' });
  assert.equal(srv.app.created().length, 1);
  await page.reload();
  await page.locator('.poll', { hasText: '確定' }).waitFor();
});

test('管理ページ(Googleの外): Google と通信できないときは知らせる。直ったあとに開き直せば使える', async () => {
  google.setDown(true);
  const page = await open(ADMIN_SITE() + '?d=' + DEPLOY);
  await page.locator('#fatal').waitFor({ state: 'visible' });
  assert.ok((await page.locator('#fatal-text').textContent()).includes('通信できません'));
  assert.equal(await page.locator('#create').isVisible(), false);
  google.setDown(false);
  await page.reload();
  await page.locator('.range-row').first().waitFor();
  errors.length = 0; // 通信を止めたぶんのエラーは、ブラウザの記録に出てよい
});

test('管理ページ(Googleの外): 「管理ページのURLを作り直す」と、前のURLでは開けなくなる。日程調整は残る', async () => {
  const page = await open(ADMIN_SITE() + '?d=' + DEPLOY, { width: 1100, height: 900 });
  await page.locator('.range-row').first().waitFor();
  await createPoll(page);
  const oldUrl = page.url();
  await page.locator('#settings > summary').click();
  await page.locator('#s-urls > summary').click();
  await page.locator('#s-rotate').click();
  assert.equal(page.url(), oldUrl); // 1回押しただけでは変えない
  await page.locator('#s-rotate').click();
  await page.locator('#s-status', { hasText: '作り直しました' }).waitFor();
  assert.match(page.url(), HASH_RE);
  assert.notEqual(page.url(), oldUrl);
  await page.reload();
  await page.locator('.poll').first().waitFor(); // 新しいURLで、前に作ったものが見える
  const old = await open(oldUrl);
  await old.locator('#fatal').waitFor({ state: 'visible' });
  assert.equal(await old.locator('#create').isVisible(), false);
});

test('管理ページ(Googleの外): 鍵が捨てられたあと、まだ誰も受け取っていなければ、前のURLで開いた人が受け取り直せる', async () => {
  const page = await open(ADMIN_SITE() + '?d=' + DEPLOY, { width: 1100, height: 900 });
  await page.locator('.range-row').first().waitFor();
  await createPoll(page);
  const oldUrl = page.url();
  const oldKey = oldUrl.slice(-64);
  assert.equal(srv.app.run('apiAdmin', oldKey, 'release').ok, true); // 作り直しの途中で通信が切れた、などで「誰も鍵を持っていない」状態
  await page.reload();
  await page.locator('.poll').first().waitFor();
  assert.match(page.url(), HASH_RE);
  assert.notEqual(page.url(), oldUrl);
  assert.equal(await page.locator('#keep-note').isVisible(), true); // 新しいURLをブックマークし直してもらう
});

test('管理ページ(Googleの外): 前に使っていた Google のページの管理URL(…/exec?admin=…)を貼り付けても、つながる', async () => {
  const key = srv.app.open().boot.key;
  assert.equal(srv.app.run('apiAdmin', key, 'setBase', { url: EXEC }).ok, true);
  assert.equal(srv.app.open({ admin: key }).boot.firstRun, false); // Google のページで、もう使い始めている
  const page = await open(ADMIN_SITE(), { width: 1100, height: 900 });
  await page.locator('#connect-url').fill(EXEC + '?admin=' + key);
  await page.locator('#connect-set').click();
  await page.locator('.range-row').first().waitFor();
  assert.equal(page.url(), ADMIN_SITE() + '#d=' + DEPLOY + '&k=' + key);
  const lost = await open(ADMIN_SITE()); // 鍵の付いていないURLだけを貼った人は、入れない(入り方を教える)
  await lost.locator('#connect-url').fill(EXEC);
  await lost.locator('#connect-set').click();
  await lost.locator('#fatal').waitFor({ state: 'visible' });
  assert.ok((await lost.locator('#fatal-text').textContent()).includes('showAdminUrl'));
});

test('管理ページ(Googleの外): Google 側が前の版のまま(デプロイし直していない)なら、やり方を教える', async () => {
  const realPost = srv.app.apiPost;
  srv.app.apiPost = (body) => (/"api":"(claim|admin)"/.test(body) ? realPost(JSON.stringify({ api: 'nope' })) : realPost(body)); // 前の版は、予約のほかは「読み取れません」と返す
  const page = await open(ADMIN_SITE() + '?d=' + DEPLOY);
  await page.locator('#fatal').waitFor({ state: 'visible' });
  assert.ok((await page.locator('#fatal-text').textContent()).includes('新バージョン'));
});

test('管理ページ(Googleのページ): 「管理ページのURLを作り直す」は出さない(Googleの外のページだけの機能)', async () => {
  const admin = await openAdmin();
  await admin.locator('#settings > summary').click();
  await admin.locator('#s-urls > summary').click();
  assert.equal(await admin.locator('#s-rotate').isVisible(), false);
  assert.equal(await admin.locator('#connect').isVisible(), false);
});
