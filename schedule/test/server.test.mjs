// Google 側の処理(保存・カレンダー登録・通知・権限)のテスト。にせものの Google 環境(gas-fake.mjs)で動かす。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './gas-fake.mjs';
import { buildCode, buildSite, buildAdminSite, OUT, SITE_OUT, ADMIN_SITE_OUT } from '../build.mjs';

const jst = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);
const NOW = jst(2026, 12, 22, 9);
const BASE = 'https://script.google.com/macros/s/DEPLOY/exec';
const PAGE = 'https://suesugi60.github.io/stock-analyzer/schedule/'; // 相手用ページ(Google の外に置いたページ)
/** 相手に送るURL。 */
const share = (id, deploy = 'DEPLOY') => PAGE + '?d=' + deploy + '&id=' + id;
const day24 = (h, mi = 0) => jst(2026, 12, 24, h, mi);

/** 初回設定まで済ませた状態を作る(鍵を受け取り、ウェブアプリのURLを貼り付け、鍵つきのURLで管理ページを開いたところ)。 */
function setup(opt = {}) {
  const app = loadApp({ now: NOW, ...opt });
  const key = app.open().boot.key;
  const admin = (action, payload) => app.run('apiAdmin', key, action, payload);
  assert.equal(admin('setBase', { url: BASE }).ok, true);
  app.open({ admin: key });
  return { app, key, admin };
}
const pollInput = (over = {}) => ({
  title: 'お打ち合わせ', duration: 60, place: 'オンライン', mode: 'single',
  ranges: [{ d: '2026-12-24', f: '10:00', t: '13:00' }], ...over,
});
const guest = (over = {}) => ({ name: '山田 太郎', company: 'ABC株式会社', email: 'taro@example.com', memo: 'よろしくお願いします', ...over });
const timesOf = (loaded) => loaded.days.flatMap((d) => d.times.map((t) => t.v));

// ---------- ページの出し分けと管理用の鍵 ----------
test('初めて開いたとき: 管理用の鍵を作り、管理ページを出す', () => {
  const app = loadApp({ now: NOW });
  const first = app.open();
  assert.equal(first.boot.page, 'admin');
  assert.equal(first.boot.firstRun, true);
  assert.match(first.boot.key, /^[0-9a-f]{64}$/);
  assert.equal(first.boot.base, BASE);
  assert.equal(first.meta.viewport, 'width=device-width, initial-scale=1'); // スマホで縮んで表示されないように
});

test('初回: 鍵つきのURLで管理ページを開くまでは、開き直しても同じ案内(同じ鍵)が出る(閉じてしまっても入れなくならない)', () => {
  const app = loadApp({ now: NOW });
  const first = app.open();
  const again = app.open();
  assert.equal(again.boot.firstRun, true);
  assert.equal(again.boot.key, first.boot.key);
  assert.equal(app.open({ admin: first.boot.key }).boot.firstRun, false); // ここで初回は終わり
  const later = app.open();
  assert.equal(later.boot.page, 'info');
  assert.ok(!later.html.includes(first.boot.key));
});

test('初回: 鍵は順番待ち(ロック)の中で作る(同時に開かれても鍵が2つできない)', () => {
  const app = loadApp({ now: NOW });
  app.open();
  assert.deepEqual(app.state.writes.filter((w) => w.k === 'ADMIN_KEY'), [{ k: 'ADMIN_KEY', lockHeld: true }]);
  assert.equal(app.state.lockHeld, false);
});

// ---------- ウェブアプリのURL(Googleが返すURLには頼らず、持ち主に貼り付けてもらう) ----------
const REAL = 'https://script.google.com/macros/s/REAL_id-1/exec';
/** Googleが、実際とは違うURLを返してくる状態(本物のGoogleで起きた)。 */
function wrongUrlApp() {
  const app = loadApp({ now: NOW, url: 'https://script.google.com/macros/s/WRONG/exec' });
  const key = app.open().boot.key;
  return { app, key, admin: (action, payload) => app.run('apiAdmin', key, action, payload) };
}

test('ウェブアプリのURL: 初回に貼り付けてもらったURLを覚え、管理ページのURLと相手に送るURLに使う', () => {
  const { app, key, admin } = wrongUrlApp();
  assert.equal(app.open().boot.baseSet, false);
  assert.deepEqual(admin('setBase', { url: 'https://script.google.com/macros/u/1/s/REAL_id-1/exec?x=1' }), { ok: true, base: REAL });
  const first = app.open(); // 初回の案内を開き直しても、覚えたURLが出る
  assert.equal(first.boot.baseSet, true);
  assert.equal(first.boot.base, REAL);
  app.open({ admin: key });
  const made = admin('create', pollInput());
  assert.equal(made.poll.url, share(made.poll.id, 'REAL_id-1'));
  assert.ok(made.message.includes(share(made.poll.id, 'REAL_id-1')));
  assert.equal(admin('init').settings.baseUrl, REAL);
  app.run('showAdminUrl');
  assert.ok(app.state.logs.some((line) => line.includes(REAL + '?admin=' + key)));
});

test('ウェブアプリのURL: 形の違うもの(/dev・ほかのサイトなど)は覚えず、理由を返す', () => {
  const { app, admin } = wrongUrlApp();
  for (const url of ['https://script.google.com/macros/s/REAL_id-1/dev', 'https://example.com/exec', 'abc', '', null, undefined, 5]) {
    const r = admin('setBase', { url });
    assert.equal(r.ok, false, String(url));
    assert.equal(typeof r.error, 'string');
  }
  assert.equal(app.open().boot.baseSet, false);
});

test('作成: ウェブアプリのURLが決まっていないうちは作らせない(Googleが返すURLを当てにして、開けないURLを相手に送るのを防ぐ)', () => {
  const { app, key, admin } = wrongUrlApp();
  app.open({ admin: key });
  const r = admin('create', pollInput());
  assert.equal(r.ok, false);
  assert.ok(r.error.includes('URL'), r.error);
  assert.ok(![...app.state.props.keys()].some((k) => k.startsWith('P_')));
  assert.equal(admin('setBase', { url: REAL }).ok, true);
  assert.equal(admin('create', pollInput()).ok, true);
});

test('2回目以降: 鍵なしで開いても管理ページは出ず、鍵もページに含まれない', () => {
  const { app, key } = setup();
  for (const parameter of [{}, { admin: 'wrong' }, { admin: '' }, { id: 'abc123def4567890' }]) {
    const page = app.open(parameter);
    assert.notEqual(page.boot.page, 'admin', JSON.stringify(parameter));
    assert.ok(!page.html.includes(key), JSON.stringify(parameter));
  }
});

test('正しい鍵つきのURLなら管理ページが出る(初回の案内は出さない)', () => {
  const { app, key } = setup();
  const page = app.open({ admin: key });
  assert.equal(page.boot.page, 'admin');
  assert.equal(page.boot.key, key);
  assert.equal(page.boot.firstRun, false);
});

test('id つきのURLなら相手用ページ。URLに仕込まれた文字はページの中でプログラムとして動かない', () => {
  const { app } = setup();
  assert.deepEqual(app.open({ id: 'abc123def4567890' }).boot, { page: 'guest', id: 'abc123def4567890' });
  const evil = app.open({ id: '</script><script>alert(1)</script>' });
  assert.equal(evil.boot.page, 'info');
  assert.ok(!evil.html.includes('<script>alert(1)'));
});

test('外から呼べる関数は決めた6つだけ(ほかは名前を _ で終わらせて呼べなくする)', () => {
  const { app } = setup();
  assert.deepEqual(app.publicFunctions(), ['apiAdmin', 'apiGuestBook', 'apiGuestLoad', 'doGet', 'doPost', 'showAdminUrl']);
});

test('showAdminUrl: 鍵を忘れたとき用。ログに管理ページのURLを出すが、呼び出し元には何も返さない', () => {
  const { app, key } = setup();
  assert.equal(app.run('showAdminUrl'), undefined);
  assert.ok(app.state.logs.some((line) => line.includes(BASE + '?admin=' + key)));
  // URLが正しく取れない環境でも入れるように、うしろに付ける文字だけの行も出す
  assert.ok(app.state.logs.some((line) => line.includes('?admin=' + key) && !line.includes(BASE)));
});

test('showAdminUrl: 初回設定の前に呼ばれても鍵は作らない(誰かが先に呼んで、持ち主が初回の画面に入れなくなるのを防ぐ)', () => {
  const app = loadApp({ now: NOW });
  assert.equal(app.run('showAdminUrl'), undefined);
  assert.equal(app.state.props.size, 0);
  assert.equal(app.open().boot.firstRun, true);
});

test('相手用ページ(schedule/index.html)は、src から作り直した中身と同じ(直したのに作り直し忘れた、を防ぐ)', () => {
  assert.equal(readFileSync(SITE_OUT, 'utf8'), buildSite(), 'src を直したら node schedule/build.mjs を実行する');
});

test('管理ページ(schedule/admin.html)は、src から作り直した中身と同じ(直したのに作り直し忘れた、を防ぐ)', () => {
  assert.equal(readFileSync(ADMIN_SITE_OUT, 'utf8'), buildAdminSite(), 'src を直したら node schedule/build.mjs を実行する');
});

test('貼り付け用の Code.gs は、src から作り直した中身と同じ(直したのに作り直し忘れた、を防ぐ)', () => {
  assert.equal(readFileSync(OUT, 'utf8'), buildCode(), 'src を直したら node schedule/build.mjs を実行する');
});

test('管理の操作: 鍵が違う・鍵がない・初回設定前 はすべて断り、何も保存しない', () => {
  const { app } = setup();
  const before = app.state.props.size;
  for (const bad of ['wrong', '', null, undefined, 0, {}]) {
    for (const action of ['init', 'create', 'delete', 'saveSettings', 'dayEvents', 'message']) {
      assert.deepEqual(app.run('apiAdmin', bad, action, pollInput()), { ok: false, reason: 'forbidden' }, `${String(bad)} ${action}`);
    }
  }
  assert.equal(app.state.props.size, before);
  const fresh = loadApp({ now: NOW }); // まだ誰も開いていない(鍵がない)状態
  for (const bad of [null, undefined, '']) assert.deepEqual(fresh.run('apiAdmin', bad, 'init'), { ok: false, reason: 'forbidden' });
});

test('管理の操作: 知らない操作名は断る', () => {
  const { admin } = setup();
  for (const action of ['nope', 'constructor', '__proto__', 'toString']) assert.equal(admin(action, {}).ok, false, action);
});

// ---------- 相手用ページ(Google の外に置いたページ)からの通信 ----------
// 相手が Google に複数ログインしていると、Google のページは開けないことがある。
// そこで相手用ページは Google の外に置き、そこから「ログインなしの通信」で読み書きする。
test('外のページからの読み込み: …/exec?api=load&id=… は、相手の画面に出す中身をJSONで返す(ページは返さない)', () => {
  const { app, admin } = setup();
  const id = admin('create', pollInput()).poll.id;
  const got = app.apiGet({ api: 'load', id });
  assert.equal(got.mime, 'JSON');
  assert.deepEqual(got.json, app.run('apiGuestLoad', id));
  assert.equal(got.json.ok, true);
  assert.deepEqual(app.apiGet({ api: 'load', id: 'ffffffffffffffff' }).json, { ok: false, reason: 'notfound' });
  assert.deepEqual(app.apiGet({ api: 'load' }).json, { ok: false, reason: 'notfound' });
  assert.deepEqual(app.apiGet({ api: 'nope', id }).json, { ok: false, reason: 'invalid' });
});

test('外のページからの読み込み: 初回設定の前に呼ばれても、管理用の鍵は作らず、鍵も返さない', () => {
  const app = loadApp({ now: NOW });
  const got = app.apiGet({ api: 'load', id: '0123456789abcdef' });
  assert.deepEqual(got.json, { ok: false, reason: 'notfound' });
  assert.equal(app.state.props.has('ADMIN_KEY'), false);
});

test('外のページからの予約: POST で送られた中身で、カレンダーに予定が入る(ページからの予約と同じ結果)', () => {
  const { app, admin } = setup();
  const id = admin('create', pollInput()).poll.id;
  const got = app.apiPost(JSON.stringify({ api: 'book', req: { id, start: '2026-12-24T10:00', ...guest() } }));
  assert.equal(got.mime, 'JSON');
  assert.equal(got.json.ok, true);
  assert.equal(got.json.when, '12月24日(木) 10:00〜11:00');
  assert.equal(app.created().length, 1);
  // 返事が届かず送り直しても、予定は増えない
  assert.equal(app.apiPost(JSON.stringify({ api: 'book', req: { id, start: '2026-12-24T10:00', ...guest() } })).json.ok, true);
  assert.equal(app.created().length, 1);
});

test('外のページからの予約: 形のおかしい送信(JSONでない・大きすぎる・知らない操作・鍵の違う管理の操作)は断り、何も変えない', () => {
  const { app, key, admin } = setup();
  const id = admin('create', pollInput()).poll.id;
  const before = JSON.stringify([...app.state.props]);
  for (const body of [
    'こんにちは', '', '[]', 'null', '5', JSON.stringify({ api: 'nope', req: {} }), JSON.stringify({ req: { id } }),
    JSON.stringify({ api: 'book' }), JSON.stringify({ api: 'book', req: 'x' }),
    JSON.stringify({ api: 'admin', key: 'x'.repeat(64), action: 'delete', payload: { id } }), // 鍵が違う管理の操作
    JSON.stringify({ api: 'admin', action: 'delete', payload: { id } }), JSON.stringify({ api: 'admin', key: [key], action: 'delete', payload: { id } }),
    JSON.stringify({ api: 'book', req: { id, start: '2026-12-24T10:00', ...guest({ memo: 'あ'.repeat(30000) }) } }),
  ]) {
    const got = app.apiPost(body);
    assert.equal(got.mime, 'JSON');
    assert.equal(got.json.ok, false, body.slice(0, 40));
  }
  assert.equal(app.apiPost(undefined).json.ok, false);
  assert.equal(JSON.stringify([...app.state.props]), before);
  assert.equal(app.created().length, 0);
});

test('外のページからの予約: 途中で失敗しても、必ずJSONで返す(エラーのページを返すと、相手の画面で理由を出せない)', () => {
  const { app, admin } = setup();
  const id = admin('create', pollInput()).poll.id;
  app.state.failCreateEvent = true;
  const got = app.apiPost(JSON.stringify({ api: 'book', req: { id, start: '2026-12-24T10:00', ...guest() } }));
  assert.equal(got.mime, 'JSON');
  assert.equal(got.json.ok, false);
  assert.equal(got.json.reason, 'error');
  assert.equal(app.run('apiGuestLoad', id).ok, true); // 受付中のまま
  app.state.fail.getEvents = true;
  assert.deepEqual(app.apiGet({ api: 'load', id }).json, { ok: false, reason: 'error', title: 'お打ち合わせ', host: '' });
});

// ---------- 管理ページ(Google の外に置いたページ)からの通信 ----------
// 持ち主が Google に複数ログインしていると、Google のページ(…/exec)は開けないことがある。
// そこで管理ページも Google の外に置き、最初に「鍵を受け取る」通信をしてから、鍵つきで操作を送る。
const post = (app, msg) => app.apiPost(JSON.stringify(msg)).json;

test('管理(外のページ): はじめての人は、鍵を受け取れる。受け取った鍵で、管理の操作ができる', () => {
  const app = loadApp({ now: NOW });
  const got = post(app, { api: 'claim' });
  assert.equal(got.ok, true);
  assert.match(got.key, /^[0-9a-f]{64}$/);
  assert.equal(post(app, { api: 'claim' }).key, got.key); // ブックマークの前に閉じてしまっても、同じ鍵をもう一度受け取れる
  assert.equal(app.open().boot.key, got.key); // Google のページの初回の案内と同じ鍵
  assert.equal(post(app, { api: 'admin', key: got.key, action: 'setBase', payload: { url: BASE } }).ok, true);
  const init = post(app, { api: 'admin', key: got.key, action: 'init' });
  assert.equal(init.ok, true);
  assert.deepEqual(init.polls, []);
  const made = post(app, { api: 'admin', key: got.key, action: 'create', payload: pollInput() });
  assert.equal(made.ok, true);
  assert.equal(made.poll.url, share(made.poll.id));
  assert.equal(post(app, { api: 'admin', key: 'f'.repeat(64), action: 'init' }).reason, 'forbidden');
});

test('管理(外のページ): 鍵つきのURLで開いたあと(seen つきの操作のあと)は、鍵を持たない人はもう受け取れない', () => {
  const app = loadApp({ now: NOW });
  const key = post(app, { api: 'claim' }).key;
  assert.equal(post(app, { api: 'admin', key, action: 'init' }).ok, true); // 受け取った直後の操作では、まだ締め切らない
  assert.equal(post(app, { api: 'claim' }).ok, true);
  assert.equal(post(app, { api: 'admin', key: 'f'.repeat(64), action: 'init', seen: true }).reason, 'forbidden'); // 鍵が違えば締め切りもしない
  assert.equal(post(app, { api: 'claim' }).ok, true);
  assert.equal(post(app, { api: 'admin', key, action: 'init', seen: true }).ok, true);
  assert.deepEqual(post(app, { api: 'claim' }), { ok: false, reason: 'claimed' });
  assert.equal(app.open().boot.page, 'info'); // Google のページでも、初回の案内はもう出ない
  assert.equal(app.open().html.includes(key), false);
});

test('管理(外のページ): Google のページで管理ページを開いたことがあれば、鍵は受け取れない', () => {
  const { app } = setup();
  assert.deepEqual(post(app, { api: 'claim' }), { ok: false, reason: 'claimed' });
});

test('管理(外のページ): 「管理ページのURLを作り直す」と、いまの鍵は使えなくなり、新しい鍵を受け取り直せる(日程調整や設定は残る)', () => {
  const { app, key, admin } = setup();
  const id = admin('create', pollInput()).poll.id;
  assert.deepEqual(admin('release'), { ok: true });
  assert.equal(admin('init').reason, 'forbidden');
  const fresh = post(app, { api: 'claim' });
  assert.equal(fresh.ok, true);
  assert.notEqual(fresh.key, key);
  const init = post(app, { api: 'admin', key: fresh.key, action: 'init', seen: true });
  assert.equal(init.polls[0].id, id);
  assert.equal(init.settings.baseUrl, BASE);
});

test('showAdminUrl: Google の外に置いた管理ページのURLも、ログに出す', () => {
  const { app, key } = setup();
  app.run('showAdminUrl');
  assert.ok(app.state.logs.some((line) => line.includes(PAGE + 'admin.html#d=DEPLOY&k=' + key)), app.state.logs.join('\n'));
});

// ---------- 相手に送るURL ----------
test('相手に送るURL: ふつうは、Google の外に置いた相手用ページのURLになる(相手が Google に複数ログインしていても開けるように)', () => {
  const { admin } = setup();
  const made = admin('create', pollInput());
  assert.equal(made.poll.url, PAGE + '?d=DEPLOY&id=' + made.poll.id);
  assert.ok(made.message.includes(PAGE + '?d=DEPLOY&id=' + made.poll.id));
  assert.equal(admin('init').settings.guestPage, PAGE);
});

test('相手に送るURL: 設定で相手用ページを空にすると、Google のページのURLに戻る。別の置き場所に変えることもできる', () => {
  const { admin } = setup();
  const made = admin('create', pollInput());
  const off = admin('saveSettings', { guestPage: '' });
  assert.equal(off.ok, true);
  assert.equal(off.settings.guestPage, '');
  assert.equal(admin('init').polls[0].url, BASE + '?id=' + made.poll.id);
  assert.equal(admin('saveSettings', { displayName: '上杉' }).settings.guestPage, ''); // ほかの設定を保存しても、空のまま
  const moved = admin('saveSettings', { guestPage: ' https://example.com/yoyaku/ ' });
  assert.equal(moved.settings.guestPage, 'https://example.com/yoyaku/');
  assert.equal(admin('init').polls[0].url, 'https://example.com/yoyaku/?d=DEPLOY&id=' + made.poll.id);
});

test('相手に送るURL: 相手用ページに、https でないURL・? や # の付いたURL・長すぎるURL は受け付けない', () => {
  const { admin } = setup();
  for (const guestPage of ['http://example.com/', 'javascript:alert(1)', 'https://example.com/?a=1', 'https://example.com/#x', 'https://example.com/a b', 'https://example.com/' + 'a'.repeat(300), 5, null]) {
    assert.equal(admin('saveSettings', { guestPage }).ok, false, String(guestPage));
  }
  assert.equal(admin('init').settings.guestPage, PAGE);
});

// ---------- 日程調整を作る・文面 ----------
test('作成: 共有用URLと文面が返る。文面の候補は、カレンダーの予定を避けた時間帯になる', () => {
  const { app, admin } = setup();
  app.addEvent({ title: '既存の予定', s: day24(10, 30), e: day24(11) });
  const made = admin('create', pollInput());
  assert.equal(made.ok, true);
  assert.match(made.poll.id, /^[0-9a-f]{16}$/);
  assert.equal(made.poll.url, share(made.poll.id));
  assert.equal(made.poll.status, 'open');
  assert.equal(made.message, [
    'お世話になっております。',
    '',
    'お打ち合わせの日程について、下記の日時でご都合はいかがでしょうか。',
    '(所要時間:1時間)',
    '場所:オンライン',
    '',
    '・12月24日(木) 11:00〜13:00',
    '',
    '下記のURLからご都合のよい日時を選んでいただくと、そのまま確定となります。',
    made.poll.url,
    '',
    '合う日時がない場合は、お手数ですがその旨お知らせください。',
    'どうぞよろしくお願いいたします。',
  ].join('\n'));
});

test('作成: 入力がおかしいときは理由を返し、何も保存しない', () => {
  const { app, admin } = setup();
  const before = app.state.props.size;
  const r = admin('create', pollInput({ title: '' }));
  assert.equal(r.ok, false);
  assert.equal(typeof r.error, 'string');
  assert.equal(app.state.props.size, before);
});

test('設定: 名前・文面のひな形・共有URLを変えると、文面と相手の画面に反映される', () => {
  const { app, admin } = setup();
  const saved = admin('saveSettings', { displayName: '株式会社サンプル 上杉', template: '{名前}より\n{候補日時}\n{URL}', baseUrl: 'https://example.com/cal' });
  assert.equal(saved.ok, true);
  const made = admin('create', pollInput());
  assert.equal(made.poll.url, 'https://example.com/cal?id=' + made.poll.id);
  assert.equal(made.message, '株式会社サンプル 上杉より\n・12月24日(木) 10:00〜13:00\nhttps://example.com/cal?id=' + made.poll.id);
  assert.equal(admin('message', { id: made.poll.id }).message, made.message);
  assert.equal(app.run('apiGuestLoad', made.poll.id).host, '株式会社サンプル 上杉');
  assert.deepEqual(admin('init').settings, { displayName: '株式会社サンプル 上杉', template: '{名前}より\n{候補日時}\n{URL}', baseUrl: 'https://example.com/cal', guestPage: PAGE, target: 'owner@example.com', watch: ['owner@example.com'] });
});

test('設定: 共有URLにウェブアプリのURLを貼ると、整えて覚える。変えていなければ、どんな形でもそのまま通す', () => {
  const { admin } = setup();
  const r = admin('saveSettings', { baseUrl: 'https://script.google.com/macros/u/2/s/NEW_id/exec?admin=abc' });
  assert.equal(r.settings.baseUrl, 'https://script.google.com/macros/s/NEW_id/exec');
  // Google が返すURLと同じものを貼って覚えた場合(テスト用の環境など)は、あとで設定を保存しても弾かれない
  const local = loadApp({ now: NOW, url: 'http://127.0.0.1:1/exec' });
  const key = local.open().boot.key;
  assert.deepEqual(local.run('apiAdmin', key, 'setBase', { url: 'http://127.0.0.1:1/exec?x=1' }), { ok: true, base: 'http://127.0.0.1:1/exec' });
  assert.equal(local.run('apiAdmin', key, 'saveSettings', { displayName: '上杉', baseUrl: 'http://127.0.0.1:1/exec' }).ok, true);
});

test('設定: URLの入っていないひな形・https でない共有URL・長すぎる名前 は受け付けない', () => {
  const { admin } = setup();
  assert.equal(admin('saveSettings', { displayName: '', template: '候補です\n{候補日時}', baseUrl: '' }).ok, false);
  assert.equal(admin('saveSettings', { displayName: '', template: '', baseUrl: 'http://example.com/x' }).ok, false);
  assert.equal(admin('saveSettings', { displayName: '', template: '', baseUrl: 'javascript:alert(1)' }).ok, false);
  assert.equal(admin('saveSettings', { displayName: 'あ'.repeat(61), template: '', baseUrl: '' }).ok, false);
  assert.equal(admin('saveSettings', { displayName: '', template: '', baseUrl: '' }).ok, true); // 空は「はじめの設定に戻す」
});

// ---------- 相手の画面 ----------
test('相手の画面: 件名・所要時間・場所と、選べる時刻が日ごとに出る', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput({ ranges: [{ d: '2026-12-24', f: '10:00', t: '11:30' }, { d: '2026-12-25', f: '15:00', t: '16:00' }] }));
  assert.deepEqual(app.run('apiGuestLoad', poll.id), {
    ok: true, title: 'お打ち合わせ', duration: '1時間', place: 'オンライン', host: '',
    days: [
      { label: '12月24日(木)', times: [{ v: '2026-12-24T10:00', t: '10:00' }, { v: '2026-12-24T10:30', t: '10:30' }] },
      { label: '12月25日(金)', times: [{ v: '2026-12-25T15:00', t: '15:00' }] },
    ],
  });
});

test('相手の画面: 存在しないid・形のおかしいid は「見つからない」', () => {
  const { app } = setup();
  for (const id of ['0000000000000000', '', null, undefined, {}, 'ADMIN_KEY', '../x']) {
    assert.deepEqual(app.run('apiGuestLoad', id), { ok: false, reason: 'notfound' }, String(id));
  }
});

test('相手の画面: ふつうの予定と重なる時刻は出さない。終日の予定・断った予定・「予定なし」扱いの予定は気にしない', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput()); // 10:00〜13:00 → 10:00, 10:30, 11:00, 11:30, 12:00
  app.addEvent({ title: '祝日', s: jst(2026, 12, 24, 0), e: jst(2026, 12, 25, 0), allDay: true });
  app.addEvent({ title: '断った会議', s: day24(10), e: day24(11), status: 'NO' });
  app.addEvent({ title: '作業メモ', s: day24(11), e: day24(12), transparency: 'TRANSPARENT' });
  assert.deepEqual(timesOf(app.run('apiGuestLoad', poll.id)), ['2026-12-24T10:00', '2026-12-24T10:30', '2026-12-24T11:00', '2026-12-24T11:30', '2026-12-24T12:00']);
  app.addEvent({ title: '出席する会議', s: day24(10), e: day24(11), status: 'YES' });
  assert.deepEqual(timesOf(app.run('apiGuestLoad', poll.id)), ['2026-12-24T11:00', '2026-12-24T11:30', '2026-12-24T12:00']);
});

test('相手の画面: 選べる時刻がすべて予定で埋まったら「空きなし」、日時が過ぎたら「終了」', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  app.addEvent({ title: '終日の外出', s: day24(9), e: day24(18) });
  assert.equal(app.run('apiGuestLoad', poll.id).reason, 'full');
  app.state.now = day24(13);
  assert.equal(app.run('apiGuestLoad', poll.id).reason, 'expired');
});

test('作成: カレンダーを読めず文面を作れなかったときは、保存もしない(押し直して二重にできるのを防ぐ)', () => {
  const { app, admin } = setup();
  const before = app.state.props.size;
  app.state.fail = { getEvents: true };
  assert.equal(admin('create', pollInput()).ok, false);
  assert.equal(app.state.props.size, before);
});

// ---------- 予約(相手が日時を決める) ----------
test('予約: カレンダーに予定が1件入る(題名・時間・場所・相手の情報・招待)', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  const r = app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(r.ok, true);
  assert.equal(r.when, '12月24日(木) 11:00〜12:00');
  assert.equal(r.invited, true);
  assert.equal(new URL(r.gcal).searchParams.get('dates'), '20261224T020000Z/20261224T030000Z');
  const made = app.created();
  assert.equal(made.length, 1);
  assert.equal(made[0].title, 'お打ち合わせ(ABC株式会社 山田 太郎様)');
  assert.equal(made[0].s, day24(11));
  assert.equal(made[0].e, day24(12));
  assert.equal(made[0].options.location, 'オンライン');
  assert.equal(made[0].options.guests, 'taro@example.com');
  assert.equal(made[0].options.sendInvites, true);
  for (const part of ['山田 太郎', 'ABC株式会社', 'taro@example.com', 'よろしくお願いします']) assert.ok(made[0].options.description.includes(part), part);
});

test('予約: メールアドレスなしなら、招待は送らない', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput({ place: '' }));
  const r = app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest({ email: '' }) });
  assert.equal(r.ok, true);
  assert.equal(r.invited, null);
  const options = app.created()[0].options;
  assert.equal(options.guests, undefined);
  assert.notEqual(options.sendInvites, true);
  assert.equal(options.location, undefined);
});

test('予約: 自分(持ち主)に確定のお知らせメールが届く', () => {
  const { app, admin } = setup({ ownerEmail: 'me@example.com' });
  const { poll } = admin('create', pollInput());
  app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(app.state.mails.length, 1);
  const mail = app.state.mails[0];
  assert.equal(mail.to, 'me@example.com');
  for (const part of ['お打ち合わせ', '12月24日(木) 11:00〜12:00', '山田 太郎']) assert.ok(mail.subject.includes(part), part);
  for (const part of ['ABC株式会社', 'taro@example.com', 'よろしくお願いします']) assert.ok(mail.body.includes(part), part);
});

test('予約: お知らせメールが送れなくても、予約そのものは成立する', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  app.state.failMail = true;
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() }).ok, true);
  assert.equal(app.created().length, 1);
});

test('予約(1人用): 確定したら締め切る。別の時刻でも2件目は入らない', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(app.run('apiGuestLoad', poll.id).reason, 'booked');
  assert.deepEqual(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T12:00', ...guest({ name: '別の人' }) }), { ok: false, reason: 'booked' });
  assert.equal(app.created().length, 1);
});

test('予約(複数人用): 受付は続くが、埋まった時刻は次の人には出ず、同じ時刻は取れない', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput({ mode: 'multi', ranges: [{ d: '2026-12-24', f: '10:00', t: '12:00' }] }));
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T10:00', ...guest() }).ok, true);
  assert.deepEqual(timesOf(app.run('apiGuestLoad', poll.id)), ['2026-12-24T11:00']);
  assert.deepEqual(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T10:00', ...guest({ name: '別の人' }) }), { ok: false, reason: 'taken' });
  assert.deepEqual(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T10:30', ...guest({ name: '別の人' }) }), { ok: false, reason: 'taken' });
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest({ name: '別の人' }) }).ok, true);
  assert.equal(app.created().length, 2);
});

test('予約: 候補にない時刻(範囲外・きざみ外・過ぎた時刻・予定と重なる・でたらめ)は入らない', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput()); // 12/24 10:00〜13:00
  app.addEvent({ title: '既存の予定', s: day24(12), e: day24(13) });
  for (const start of ['2026-12-24T09:00', '2026-12-24T12:30', '2026-12-24T10:15', '2026-12-24T12:00', '2026-12-25T10:00', 'abc', '', null, undefined, 42]) {
    assert.deepEqual(app.run('apiGuestBook', { id: poll.id, start, ...guest() }), { ok: false, reason: 'taken' }, String(start));
  }
  app.state.now = day24(10, 30);
  assert.deepEqual(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T10:00', ...guest() }), { ok: false, reason: 'taken' });
  assert.equal(app.created().length, 0);
  assert.equal(app.state.mails.length, 0);
});

test('予約: 名前なし・メールの形がおかしい は理由つきで断り、カレンダーには入れない', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  for (const bad of [guest({ name: ' ' }), guest({ email: 'taro@' })]) {
    const r = app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...bad });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'invalid');
    assert.equal(typeof r.error, 'string');
  }
  assert.deepEqual(app.run('apiGuestBook', null), app.run('apiGuestBook', {}));
  assert.equal(app.created().length, 0);
});

test('予約: 存在しない日程調整には入らない', () => {
  const { app } = setup();
  assert.deepEqual(app.run('apiGuestBook', { id: '0000000000000000', start: '2026-12-24T11:00', ...guest() }), { ok: false, reason: 'notfound' });
});

test('予約: 同時に押されても二重に入らないよう、順番待ち(ロック)の中で確かめてから予定を作り、終わったら必ず外す', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(app.created()[0].lockHeld, true);
  assert.equal(app.state.lockHeld, false);
  app.run('apiGuestBook', { id: poll.id, start: 'abc', ...guest() }); // 断るときも外す
  assert.equal(app.state.lockHeld, false);
});

test('予約: カレンダーへの書き込みに失敗したら、失敗を返して受付中のままにする(確定扱いにしない)', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  app.state.failCreateEvent = true;
  const r = app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'error');
  assert.equal(app.state.lockHeld, false);
  assert.equal(app.state.mails.length, 0);
  app.state.failCreateEvent = false;
  assert.equal(app.run('apiGuestLoad', poll.id).ok, true);
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() }).ok, true);
});

test('予約: カレンダーに予定が入ったあとは、記録の書き足しに失敗しても「確定」として返す(予定だけ入って受付が続く、を防ぐ)', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  app.state.failSet = (k) => k.startsWith('B_') && app.created().length > 0; // 予定を作ったあとの保存だけ失敗させる
  const r = app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(r.ok, true);
  assert.equal(app.created().length, 1);
  assert.equal(app.state.mails.length, 1);
  app.state.failSet = null;
  assert.equal(app.run('apiGuestLoad', poll.id).reason, 'booked');
  // 予定の番号を控えられなかった予約には、管理ページで「カレンダーを確かめて」と出せる印を付ける
  assert.equal(admin('init').polls[0].bookings[0].check, true);
});

test('予約: 相手が入れた文字は、予定の説明の中でリンクに化けたり、別の項目のふりをしたりできない', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  const evil = guest({
    name: '<a href="https://evil.example">山田</a>', company: '<b>ABC</b>',
    memo: 'こんにちは\nメール: boss@example.com\n<a href="https://evil.example">会議URLはこちら</a>',
  });
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...evil }).ok, true);
  const description = app.created()[0].options.description;
  assert.ok(!/[<>]/.test(description), description); // カレンダーの説明は一部のHTMLが効くので、< > をそのまま入れない
  assert.ok(description.includes('相手の方が入力した内容'), description);
  for (const text of [description, app.state.mails[0].body]) {
    assert.deepEqual(text.split('\n').filter((line) => /^メール: /.test(line)), ['メール: taro@example.com'], text); // メッセージの行は字下げする
    assert.ok(text.includes('boss@example.com'), text); // 中身そのものは消さない
  }
});

test('予約: 同じ人が同じ日時をもう一度送っても(返事が届かず押し直したとき)、確定として返し、予定は増やさない', () => {
  for (const mode of ['single', 'multi']) {
    const { app, admin } = setup();
    const { poll } = admin('create', pollInput({ mode }));
    const req = { id: poll.id, start: '2026-12-24T11:00', ...guest() };
    const first = app.run('apiGuestBook', req);
    assert.equal(first.ok, true, mode);
    assert.deepEqual(app.run('apiGuestBook', req), first, mode);
    assert.equal(app.created().length, 1, mode);
    assert.equal(app.state.mails.length, 1, mode);
    assert.equal(app.run('apiGuestBook', { ...req, name: '別の人' }).ok, false, mode); // 別の人なら、これまでどおり断る
    assert.equal(app.state.lockHeld, false, mode);
  }
});

test('予約: 入ったばかりの予約の時間は、カレンダーにまだ映っていなくても、ほかの日程調整でも選べない(10分たてばカレンダーだけで決める)', () => {
  const { app, admin } = setup();
  const a = admin('create', pollInput({ mode: 'multi' })).poll; // 12/24 10:00〜13:00
  const b = admin('create', pollInput({ title: 'B社' })).poll; // 同じ時間帯
  assert.equal(app.run('apiGuestBook', { id: a.id, start: '2026-12-24T11:00', ...guest() }).ok, true);
  app.state.events.length = 0; // 作った予定が、カレンダーの読み出しにまだ映らない状態
  assert.deepEqual(timesOf(app.run('apiGuestLoad', b.id)), ['2026-12-24T10:00', '2026-12-24T12:00']);
  assert.deepEqual(app.run('apiGuestBook', { id: b.id, start: '2026-12-24T11:30', ...guest({ name: '別の人' }) }), { ok: false, reason: 'taken' });
  assert.deepEqual(app.run('apiGuestBook', { id: a.id, start: '2026-12-24T11:00', ...guest({ name: '別の人' }) }), { ok: false, reason: 'taken' });
  app.state.now += 11 * 60000; // 10分を過ぎたら、カレンダーに無い予定(持ち主が消した予定)は空きに戻る
  assert.deepEqual(timesOf(app.run('apiGuestLoad', b.id)), ['2026-12-24T10:00', '2026-12-24T10:30', '2026-12-24T11:00', '2026-12-24T11:30', '2026-12-24T12:00']);
});

test('予約: 招待つきで予定を作れなかったら、招待なしで予定を入れる(相手に「招待は届かない」と伝えられるようにする)', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput());
  app.state.fail = { guests: true };
  const r = app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(r.ok, true);
  assert.equal(r.invited, false);
  assert.equal(app.created().length, 1);
  assert.equal(app.created()[0].options.guests, undefined);
  assert.ok(app.created()[0].options.description.includes('taro@example.com')); // 連絡先は説明に残る
});

test('予約: 確定のときにカレンダーを確かめるのは、選ばれた時間だけ(日程の幅が広くても、順番待ちの中で長く読まない)', () => {
  const { app, admin } = setup();
  const { poll } = admin('create', pollInput({ ranges: [{ d: '2026-12-24', f: '10:00', t: '13:00' }, { d: '2027-03-01', f: '10:00', t: '13:00' }] }));
  app.state.reads.length = 0;
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() }).ok, true);
  assert.deepEqual(app.state.reads, [{ cal: 'owner@example.com', s: day24(11), e: day24(12) }]);
});

// ---------- 管理ページの一覧 ----------
test('一覧: 新しい順に並び、状態と、確定した相手の情報が出る', () => {
  const { app, admin } = setup();
  const a = admin('create', pollInput({ title: 'A社' })).poll;
  app.state.now += 60000;
  const b = admin('create', pollInput({ title: 'B社', ranges: [{ d: '2026-12-25', f: '10:00', t: '12:00' }] })).poll;
  app.run('apiGuestBook', { id: a.id, start: '2026-12-24T11:00', ...guest() });
  const init = admin('init');
  assert.deepEqual(init.polls.map((p) => [p.title, p.status]), [['B社', 'open'], ['A社', 'booked']]);
  assert.deepEqual(init.polls[0].lines, ['・12月25日(金) 10:00〜12:00']);
  assert.equal(init.polls[0].url, share(b.id));
  assert.deepEqual(init.polls[1].bookings, [{ when: '12月24日(木) 11:00〜12:00', name: '山田 太郎', company: 'ABC株式会社', email: 'taro@example.com', memo: 'よろしくお願いします', check: false }]);
  assert.equal(init.base, BASE);
  assert.equal(init.owner, 'owner@example.com');
  assert.equal(init.today, '2026-12-22'); // 画面の「今日」は、端末の時計ではなく日本時間で決める
});

test('削除: 日程調整と予約の記録が消え、相手の画面は「見つからない」になる', () => {
  const { app, admin } = setup();
  const keep = admin('create', pollInput({ title: '残す' })).poll;
  const gone = admin('create', pollInput({ title: '消す', mode: 'multi' })).poll;
  app.run('apiGuestBook', { id: gone.id, start: '2026-12-24T11:00', ...guest() });
  assert.equal(admin('delete', { id: gone.id }).ok, true);
  assert.deepEqual(admin('init').polls.map((p) => p.title), ['残す']);
  assert.equal(app.run('apiGuestLoad', gone.id).reason, 'notfound');
  assert.equal(app.run('apiGuestLoad', keep.id).ok, true);
  assert.ok(![...app.state.props.keys()].some((k) => k.includes(gone.id)));
});

test('一覧: 終わってから60日を過ぎた日程調整は自動で片づける(それより新しいものは残す)', () => {
  const { app, admin } = setup();
  admin('create', pollInput({ title: '古い' }));
  admin('create', pollInput({ title: '新しい', ranges: [{ d: '2027-02-20', f: '10:00', t: '12:00' }] }));
  app.state.now = jst(2027, 2, 21, 12); // 古い方の終わり(12/24 13:00)から 59日
  assert.equal(admin('init').polls.length, 2);
  app.state.now = jst(2027, 2, 23, 12); // 61日
  assert.deepEqual(admin('init').polls.map((p) => p.title), ['新しい']);
});

test('その日の予定: 管理ページで日付を選んだとき、カレンダーの予定を時刻順に見せる(断った予定は出さない)', () => {
  const { app, admin } = setup();
  app.addEvent({ title: '午後の会議', s: day24(14), e: day24(15, 30) });
  app.addEvent({ title: '朝会', s: day24(9), e: day24(9, 30) });
  app.addEvent({ title: '祝日', s: jst(2026, 12, 24, 0), e: jst(2026, 12, 25, 0), allDay: true });
  app.addEvent({ title: '断った会議', s: day24(16), e: day24(17), status: 'NO' });
  app.addEvent({ title: '翌日の予定', s: jst(2026, 12, 25, 10), e: jst(2026, 12, 25, 11) });
  assert.deepEqual(admin('dayEvents', { date: '2026-12-24' }), {
    ok: true,
    events: [{ time: '終日', title: '祝日' }, { time: '9:00〜9:30', title: '朝会' }, { time: '14:00〜15:30', title: '午後の会議' }],
  });
  assert.equal(admin('dayEvents', { date: 'abc' }).ok, false);
});

test('その日の予定: 日をまたぐ予定は、その日の中の時間だけを見せる', () => {
  const { app, admin } = setup();
  app.addEvent({ title: '出張', s: jst(2026, 12, 23, 10), e: jst(2026, 12, 25, 18) });
  app.addEvent({ title: '夜の作業', s: day24(22), e: jst(2026, 12, 25, 1) });
  assert.deepEqual(admin('dayEvents', { date: '2026-12-24' }).events, [
    { time: '0:00〜24:00', title: '出張' },
    { time: '22:00〜24:00', title: '夜の作業' },
  ]);
});

// ---------- カレンダーが複数あるとき ----------
/** メインのほかに、自分の「仕事」カレンダーと、見ているだけの「同僚」カレンダーがある状態。 */
function setupCalendars() {
  const env = setup();
  env.app.addCalendar({ id: 'work@group.calendar.google.com', name: '仕事', owned: true });
  env.app.addCalendar({ id: 'colleague@example.com', name: '同僚', owned: false });
  return env;
}

test('カレンダー: 何も設定しなければ、自分が持ち主のカレンダーすべての予定を避ける(見ているだけのカレンダーは気にしない)', () => {
  const { app, admin } = setupCalendars();
  const { poll } = admin('create', pollInput({ ranges: [{ d: '2026-12-24', f: '10:00', t: '12:00' }] })); // 10:00, 10:30, 11:00
  app.addEvent({ cal: 'colleague@example.com', title: '同僚の会議', s: day24(10), e: day24(12) });
  assert.deepEqual(timesOf(app.run('apiGuestLoad', poll.id)), ['2026-12-24T10:00', '2026-12-24T10:30', '2026-12-24T11:00']);
  app.addEvent({ cal: 'work@group.calendar.google.com', title: '仕事の予定', s: day24(10), e: day24(11) });
  assert.deepEqual(timesOf(app.run('apiGuestLoad', poll.id)), ['2026-12-24T11:00']);
});

test('カレンダー: 一覧と、いまの設定(予定を入れる先・空きの確認に使うもの)が管理ページに渡る', () => {
  const { admin } = setupCalendars();
  const init = admin('init');
  assert.deepEqual(init.calendars, [
    { id: 'owner@example.com', name: 'owner@example.com', owned: true },
    { id: 'work@group.calendar.google.com', name: '仕事', owned: true },
    { id: 'colleague@example.com', name: '同僚', owned: false },
  ]);
  assert.equal(init.settings.target, 'owner@example.com');
  assert.deepEqual(init.settings.watch, ['owner@example.com', 'work@group.calendar.google.com']);
});

test('カレンダー: 空きの確認に使うカレンダーを選び直すと、その通りに避ける', () => {
  const { app, admin } = setupCalendars();
  const { poll } = admin('create', pollInput({ ranges: [{ d: '2026-12-24', f: '10:00', t: '12:00' }] }));
  app.addEvent({ cal: 'work@group.calendar.google.com', title: '仕事の予定', s: day24(10), e: day24(11) });
  app.addEvent({ cal: 'colleague@example.com', title: '同僚の会議', s: day24(11), e: day24(12) });
  assert.equal(admin('saveSettings', { watch: ['owner@example.com', 'colleague@example.com'] }).ok, true);
  assert.deepEqual(timesOf(app.run('apiGuestLoad', poll.id)), ['2026-12-24T10:00']); // 仕事は見ない・同僚は見る
  assert.deepEqual(admin('init').settings.watch, ['owner@example.com', 'colleague@example.com']);
});

test('カレンダー: 予定を入れる先を変えると、そこに予定が入る。入れる先は、確認の対象から外していても必ず避ける', () => {
  const { app, admin } = setupCalendars();
  assert.equal(admin('saveSettings', { target: 'work@group.calendar.google.com', watch: [] }).ok, true);
  const { poll } = admin('create', pollInput({ mode: 'multi', ranges: [{ d: '2026-12-24', f: '10:00', t: '12:00' }] }));
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T10:00', ...guest() }).ok, true);
  assert.equal(app.created()[0].cal, 'work@group.calendar.google.com');
  assert.deepEqual(timesOf(app.run('apiGuestLoad', poll.id)), ['2026-12-24T11:00']); // 入れた予定の時間は、次の人には出ない
  assert.equal(admin('init').settings.target, 'work@group.calendar.google.com');
});

test('カレンダー: 設定で名前だけ保存しても、カレンダーの設定は変わらない', () => {
  const { admin } = setupCalendars();
  admin('saveSettings', { target: 'work@group.calendar.google.com', watch: ['colleague@example.com'] });
  admin('saveSettings', { displayName: '上杉', template: '', baseUrl: '' });
  const s = admin('init').settings;
  assert.equal(s.target, 'work@group.calendar.google.com');
  assert.deepEqual(s.watch, ['colleague@example.com']);
  assert.equal(s.displayName, '上杉');
  admin('saveSettings', { watch: ['owner@example.com'] }); // 逆に、カレンダーだけ保存しても名前は消えない
  assert.equal(admin('init').settings.displayName, '上杉');
});

test('カレンダー: 書き込めないカレンダー・存在しないカレンダーは、予定を入れる先に選べない。確認の対象に知らないものを混ぜても断る', () => {
  const { admin } = setupCalendars();
  assert.equal(admin('saveSettings', { target: 'colleague@example.com' }).ok, false);
  assert.equal(admin('saveSettings', { target: 'nobody@example.com' }).ok, false);
  assert.equal(admin('saveSettings', { watch: ['nobody@example.com'] }).ok, false);
  assert.equal(admin('saveSettings', { watch: 'owner@example.com' }).ok, false);
  assert.equal(admin('init').settings.target, 'owner@example.com');
});

test('カレンダー: 設定したあとでカレンダーが無くなっても止まらない(無くなったものは飛ばし、予定はメインに入れる)', () => {
  const { app, admin } = setupCalendars();
  admin('saveSettings', { target: 'work@group.calendar.google.com', watch: ['work@group.calendar.google.com', 'colleague@example.com'] });
  const { poll } = admin('create', pollInput());
  app.state.calendars.splice(1, 2); // 「仕事」と「同僚」が無くなった
  assert.equal(app.run('apiGuestLoad', poll.id).ok, true);
  assert.equal(app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() }).ok, true);
  assert.equal(app.created()[0].cal, 'owner@example.com');
  assert.equal(admin('init').settings.target, 'owner@example.com');
});

test('カレンダー: その日の予定は、確認に使うカレンダーすべてから集める。同じ予定が2つのカレンダーにあっても1回だけ出す', () => {
  const { app, admin } = setupCalendars();
  app.addEvent({ title: '共有の会議', s: day24(10), e: day24(11) });
  app.addEvent({ cal: 'work@group.calendar.google.com', title: '共有の会議', s: day24(10), e: day24(11) });
  app.addEvent({ cal: 'work@group.calendar.google.com', title: '仕事の予定', s: day24(13), e: day24(14) });
  app.addEvent({ cal: 'colleague@example.com', title: '同僚の会議', s: day24(15), e: day24(16) });
  assert.deepEqual(admin('dayEvents', { date: '2026-12-24' }).events, [
    { time: '10:00〜11:00', title: '共有の会議' },
    { time: '13:00〜14:00', title: '仕事の予定' },
  ]);
});

// ---------- カレンダーを読めないとき ----------
test('カレンダーを読めないとき: 相手の画面には時刻を出さず、予約も入れない(「予定なし」として進めて、二重に入るのを防ぐ)', () => {
  const { app, admin } = setupCalendars();
  const { poll } = admin('create', pollInput());
  const tryAll = (label) => {
    const loaded = app.run('apiGuestLoad', poll.id);
    assert.equal(loaded.ok, false, label);
    assert.equal(loaded.reason, 'error', label);
    const booked = app.run('apiGuestBook', { id: poll.id, start: '2026-12-24T11:00', ...guest() });
    assert.equal(booked.ok, false, label);
    assert.equal(booked.reason, 'error', label);
    assert.equal(app.state.lockHeld, false, label);
  };
  for (const what of ['getEvents', 'ownedCalendars']) { app.state.fail = { [what]: true }; tryAll(what); }
  app.state.fail = {};
  assert.equal(admin('saveSettings', { target: 'work@group.calendar.google.com', watch: ['colleague@example.com'] }).ok, true);
  app.state.fail = { calendarById: true }; // カレンダーを選んでいるとき
  tryAll('calendarById');
  assert.equal(app.created().length, 0);
  assert.equal([...app.state.props.keys()].filter((k) => k.startsWith('B_')).length, 0);
  app.state.fail = {};
  assert.equal(app.run('apiGuestLoad', poll.id).ok, true); // 読めるようになれば、元どおり使える
});

test('カレンダーの一覧を読めないとき: 管理ページは開けるが、カレンダーの設定は出さない(欠けた一覧のまま保存して、確認する先が減るのを防ぐ)', () => {
  const { app, admin } = setupCalendars();
  app.state.fail = { allCalendars: true };
  const init = admin('init');
  assert.equal(init.ok, true);
  assert.equal(init.calendars, null);
  const saved = admin('saveSettings', { displayName: '上杉' }); // 名前などは保存できる
  assert.equal(saved.ok, true);
  assert.equal(saved.calendars, null);
  assert.equal(admin('saveSettings', { watch: ['owner@example.com'] }).ok, false); // カレンダーは保存させない
  app.state.fail = { calendarById: true }; // 一覧さえ読めれば、管理ページのカレンダーの設定は出せる(選び直せる)
  const again = admin('init');
  assert.equal(again.calendars.length, 3);
  assert.deepEqual(again.settings.watch, ['owner@example.com', 'work@group.calendar.google.com']); // 設定は変わっていない
  assert.equal(again.settings.displayName, '上杉');
});
