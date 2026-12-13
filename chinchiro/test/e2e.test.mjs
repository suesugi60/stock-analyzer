// 画面のテスト(Playwright)。mock 同期とローカル HTTP サーバーで動かす。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { stamp } from './stamp-version.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const T = { timeout: 8000 };
let browser, srv, url;

before(async () => { browser = await chromium.launch(); srv = await serve(); url = srv.url; });
after(async () => { await browser?.close(); await srv?.close(); });

test('公開: index.html の JS/CSS の印(?v=)が中身と合っている(再読み込みで必ず新しい版になる)', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(stamp(html) === html, 'JS/CSS を変えたら node chinchiro/test/stamp-version.mjs を実行して、index.html の印を更新する');
});

/** 起動時の voice/<役>.mp3|m4a の存在確認(HEAD)で出る 404 は想定内なので、ページエラーに数えない。 */
const isVoiceProbe = (m) => /\/voice\/[a-z0-9_]+\.(mp3|m4a)$/.test(((m.location && m.location()) || {}).url || '');

async function newPage(ctx, path, viewport = { width: 390, height: 844 }) {
  const context = ctx || await browser.newContext({ viewport });
  context.setDefaultTimeout(T.timeout);
  // テストでは Firebase の設定を無効にする(本番の設定ファイルがあっても外に接続しない)
  await context.route('**/firebase-config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'window.FIREBASE_CONFIG = null;' }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !isVoiceProbe(m)) errors.push(m.text()); });
  await page.goto(`${url}/${path}`);
  return { page, context, errors };
}

// ---------- サイコロの演出(デモ) ----------
test('デモ: 4,5,6 を投げると3つの立体サイコロが出てシゴロの演出になる', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=4,5,6&seed=7');
  await page.locator('#stage .cube').nth(2).waitFor({ state: 'visible', ...T });
  assert.equal(await page.locator('#stage .cube').count(), 3);
  await page.locator('#stage .result-stamp[data-hand="shigoro"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.locator('#stage .result-stamp').innerText(), 'シゴロ!');
  const faces = await page.locator('#stage .cube').evaluateAll((els) => els.map((e) => Number(e.dataset.face)).sort());
  assert.deepEqual(faces, [4, 5, 6]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('デモ: ションベンは1つ器の外へ出て「ションベン!」', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=2,3,5&seed=3&shonben=1');
  await page.locator('#stage .result-stamp[data-hand="shonben"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.locator('#stage .result-stamp').innerText(), 'ションベン!');
  assert.equal(await page.locator('#stage .cube.out').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('デモ: 目なし・ピンゾロ・ヒフミ・目 の文言', async () => {
  const cases = [
    ['1,3,5', 'none', '目なし… あと2投', '&remaining=2'],
    ['1,3,5', 'none', '目なし…', '&remaining=0'],
    ['1,1,1', 'pinzoro', 'ピンゾロ!!', ''],
    ['1,2,3', 'hifumi', 'ヒフミ…', ''],
    ['2,2,5', 'me', '5の目', ''],
    ['6,6,6', 'zoro', '6ゾロ!', ''],
  ];
  for (const [dice, hand, text, extra] of cases) {
    const { page, context } = await newPage(null, `index.html?demo=1&dice=${dice}&seed=5&skip=1${extra}`);
    await page.locator(`#stage .result-stamp[data-hand="${hand}"]`).waitFor({ state: 'visible', ...T });
    assert.equal(await page.locator('#stage .result-stamp').innerText(), text, dice);
    await context.close();
  }
});

test('デモ: タップで演出を飛ばせる(2秒以内に結果)', async () => {
  const { page, context } = await newPage(null, 'index.html?demo=1&dice=2,2,5&seed=9');
  await page.locator('#stage .cube').nth(0).waitFor({ state: 'visible', ...T });
  const t0 = Date.now();
  await page.locator('#stage').click({ position: { x: 20, y: 20 } });
  await page.locator('#stage .result-stamp[data-hand="me"]').waitFor({ state: 'visible', ...T });
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0}ms`);
  await context.close();
});

test('不正な出目でも落ちない: dice=9,0,x → 演出を飛ばして「?」を表示、ページエラーなし', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=9,0,x&seed=1');
  await page.locator('#stage .result-stamp[data-hand="invalid"]').waitFor({ state: 'visible', ...T });
  assert.equal(await page.locator('#stage .result-stamp').innerText(), '?');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- 親機 ----------
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/;
// table: 一度に対決する人数。ここでは 1(1対1)を既定にして、今までの流れのテストをそのまま使う。複数人のテストは table を渡す
async function createRoom(page, { name = '配信者', mode = 'points', unit = '10', drink = 'sip', start = null, table = '1' } = {}) {
  await page.locator('#screen-host-entry').waitFor({ state: 'visible', ...T });
  await page.locator('#host-name').fill(name);
  await page.click(`[data-table="${table}"]`);
  await page.click(`[data-mode="${mode}"]`);
  if (start) await page.click(`[data-start="${start}"]`);
  await page.click(`[data-unit="${unit}"]`);
  await page.click(`[data-drink="${drink}"]`);
  await page.click('#create-room');
  await page.locator('#screen-host').waitFor({ state: 'visible', ...T });
  return (await page.locator('#room-code').innerText()).trim();
}
const readRoom = (page, code) => page.evaluate((c) => JSON.parse(localStorage.getItem('chinchiro.mock.db')).rooms[c], code);

test('親機: 名前とモードを選んで部屋を作ると、4文字のコードと参加URLが出る', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(page, { mode: 'both', unit: '20', drink: 'half' });
  assert.match(code, CODE_RE);
  assert.ok((await page.locator('#join-url').innerText()).includes(`room=${code}`));
  assert.match(await page.locator('#host-record').innerText(), /100/);
  const room = await readRoom(page, code);
  assert.equal(room.state.phase, 'lobby');
  assert.deepEqual(room.settings, { mode: 'both', unit: 20, drinkUnit: 'half', hostName: '配信者', hostChar: 'momotaro', startPoints: 100, table: 1 });
  assert.ok(room.hostUid);
  assert.deepEqual(errors, []);
  await context.close();
});

test('表示専用: ?room=CODE&stage=1 を開くと同じ部屋の状態が見え、ボタンが無い', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(page);
  const stagePage = await context.newPage();
  await stagePage.goto(`${url}/index.html?mock=1&room=${code}&stage=1`);
  await stagePage.locator('#screen-stage').waitFor({ state: 'visible', ...T });
  assert.ok((await stagePage.locator('#screen-stage').innerText()).includes(code));
  assert.equal(await stagePage.locator('#screen-stage button').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('親機: 再読み込みすると同じ部屋に直接戻る', async () => {
  const { page, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(page);
  await page.reload();
  await page.locator('#screen-host').waitFor({ state: 'visible', ...T });
  assert.equal((await page.locator('#room-code').innerText()).trim(), code);
  await context.close();
});

// ---------- リスナー ----------
async function openListener(context, code, extra = '') {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !isVoiceProbe(m)) errors.push(m.text()); });
  await page.goto(`${url}/index.html?mock=1&room=${code}${extra}`);
  return { page, errors };
}
async function joinAs(context, code, name, char) {
  const { page, errors } = await openListener(context, code);
  await page.locator('#screen-join').waitFor({ state: 'visible', ...T });
  await page.locator('#join-name').fill(name);
  if (char) {
    await page.locator('#join-avatar').click();
    await page.click(`#screen-pick .pick[data-char="${char}"]`);
    await page.locator('#screen-join').waitFor({ state: 'visible', ...T });
  }
  await page.click('#join-challenge');
  await page.locator('#screen-listener').waitFor({ state: 'visible', ...T });
  return { page, errors };
}

test('リスナー: 名前とキャラを入れて挑戦すると、親機の順番待ちに出る', async () => {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const a = await joinAs(context, code, 'うさ', 'kappa');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#queue .queue-row').count(), 1);
  assert.ok((await host.locator('#queue .queue-row .qname').first().innerText()).includes('うさ'));
  assert.equal(await host.locator('#queue .queue-row .avatar svg').count(), 1);
  assert.match(await a.page.locator('#my-status').innerText(), /1 番目/);
  const b = await joinAs(context, code, 'たろ', 'akaoni');
  await b.page.locator('#my-status').filter({ hasText: '2 番目' }).waitFor({ state: 'visible', ...T });
  await host.locator('#queue .queue-row').nth(1).waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.equal(Object.keys(room.players).length, 2);
  assert.equal(Object.keys(room.queue).length, 2);
  const me = Object.values(room.players).find((p) => p.name === 'うさ');
  assert.equal(me.char, 'kappa');
  assert.equal(me.online, true);
  assert.equal(me.points, undefined, 'リスナーは自分の点数を書かない');
  assert.deepEqual(errors.concat(a.errors, b.errors), []);
  await context.close();
});

test('名前の HTML はエスケープ: <b>x</b> が文字のまま出る', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  await joinAs(context, code, '<b>x</b>');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('#queue .queue-row .qname').first().innerText()).includes('<b>x</b>'));
  assert.equal(await host.locator('#queue .queue-row .qname b').count(), 0);
  await context.close();
});

test('親機の「ブロック」で列から消え、本人は「参加できません」になる。「非表示」で名前が？？？になる', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const a = await joinAs(context, code, 'あらし');
  const b = await joinAs(context, code, 'ふつう');
  await host.locator('#queue .queue-row').nth(1).waitFor({ state: 'visible', ...T });
  await host.locator('#queue .queue-row').first().locator('[data-act="hide"]').click();
  await host.locator('#queue .queue-row .qname').filter({ hasText: '？？？' }).waitFor({ state: 'visible', ...T });
  await host.locator('#queue .queue-row').first().locator('[data-act="ban"]').click();
  await host.locator('#queue .queue-row').filter({ hasText: 'ふつう' }).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#queue .queue-row').count(), 1);
  await a.page.locator('#screen-banned').waitFor({ state: 'visible', ...T });
  assert.match(await b.page.locator('#my-status').innerText(), /1 番目/);
  await context.close();
});

async function injectPresence(host, code, n) {
  await host.evaluate(([c, k]) => {
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].presence = Object.fromEntries(Array.from({ length: k }, (_, i) => [`ghost${i}`, true]));
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
  }, [code, n]);
}

test('満員: 観戦が80人を超えたら(81人目から)満員表示。80人なら入れる', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  await injectPresence(host, code, 80);
  const ok = await openListener(context, code);
  await ok.page.locator('#screen-join').waitFor({ state: 'visible', ...T });
  await injectPresence(host, code, 81);
  const { page } = await openListener(context, code);
  await page.locator('#screen-full').waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.equal(Object.keys(room.presence).length, 81, '満員のときは自分の presence を書かない');
  await context.close();
});

// ---------- 対戦 ----------
// quick=1: 演出を一瞬で終える(流れのテスト用)
async function setupMatch(names = [['うさ', 'kappa']], opts = {}, hostExtra = '') {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1&quick=1' + hostExtra, { width: 1280, height: 720 });
  const code = await createRoom(host, opts);
  const kids = [];
  for (const [n, c] of names) {
    const { page, errors: e } = await openListener(context, code, '&quick=1');
    await page.locator('#screen-join').waitFor({ state: 'visible', ...T });
    await page.locator('#join-name').fill(n);
    if (c) { await page.locator('#join-avatar').click(); await page.click(`#screen-pick .pick[data-char="${c}"]`); }
    await page.click('#join-challenge');
    await page.locator('#screen-listener').waitFor({ state: 'visible', ...T });
    kids.push({ page, errors: e });
  }
  await host.locator('#queue .queue-row').nth(names.length - 1).waitFor({ state: 'visible', ...T });
  return { host, context, errors, code, kids };
}
const phaseOf = async (page, code) => (await readRoom(page, code)).state.phase;

/** 親が振る → 子が振る を、結果が出るまで繰り返す(引き分けも続ける)。 */
async function playUntilResult(host, kid, code) {
  for (let guard = 0; guard < 30; guard++) {
    const phase = await phaseOf(host, code);
    if (phase === 'result') return;
    if (phase === 'parent') { await host.locator('#host-roll').waitFor({ state: 'visible', ...T }); await host.click('#host-roll'); }
    else if (phase === 'child') { await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T }); await kid.click('#listener-roll'); }
    else throw new Error('想定外の phase: ' + phase);
    await host.waitForTimeout(400);
  }
  throw new Error('結果が出ません');
}

test('対戦: 親が振り、子が振ると両画面に同じ出目と結果が出て点数が動く', async () => {
  const { host, context, errors, code, kids } = await setupMatch();
  const kid = kids[0].page;
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  assert.equal(await phaseOf(host, code), 'parent');
  assert.equal(await host.locator('#queue .queue-row').count(), 0, '対戦中の人は列から外れる');
  await kid.locator('#my-status').filter({ hasText: '親が振っています' }).waitFor({ state: 'visible', ...T });
  await playUntilResult(host, kid, code);
  const room = await readRoom(host, code);
  const res = room.state.result;
  assert.ok(res && res.winner !== 'draw');
  assert.ok(res.mult >= 1);
  const me = Object.values(room.players)[0];
  assert.equal(room.state.host.points + me.points, 200, '点数は親と子の間で移る');
  assert.equal(Math.abs(me.points - 100), 10 * res.mult);
  assert.equal(me.wins + me.losses, 1);
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  const hostVs = await host.locator('.arena .center .win-name').innerText();
  const kidVs = await kid.locator('.arena .center .win-name').innerText();
  assert.equal(hostVs, kidVs);
  assert.ok(hostVs.includes('の勝ち'), hostVs);
  assert.ok((await host.locator('.arena .center .why').innerText()).length > 0, '勝った理由が出る');
  assert.ok((await kid.locator('#my-status').innerText()).includes(res.winner === 'child' ? '勝ち' : '負け'));
  assert.deepEqual(errors.concat(kids[0].errors), []);
  await context.close();
});

test('両画面に器の場面が出て、止まった出目が同じ', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const { page: kid } = await openListener(context, code);
  await kid.locator('#join-name').fill('うさ');
  await kid.click('#join-challenge');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#stage-overlay').waitFor({ state: 'visible', ...T });
  await kid.locator('#stage-overlay').waitFor({ state: 'visible', ...T });
  await host.locator('#stage').click({ position: { x: 10, y: 10 } });
  await kid.locator('#stage').click({ position: { x: 10, y: 10 } });
  const faces = async (p) => (await p.locator('#stage .cube').evaluateAll((els) => els.map((e) => e.dataset.face))).join(',');
  await host.locator('#stage .cube[data-face]').nth(2).waitFor({ state: 'attached', ...T });
  await kid.locator('#stage .cube[data-face]').nth(2).waitFor({ state: 'attached', ...T });
  assert.equal(await faces(host), await faces(kid));
  const stamp = (p) => p.locator('#stage .result-stamp').evaluate((e) => e.textContent);
  assert.equal(await stamp(host), await stamp(kid));
  assert.notEqual(await stamp(host), '');
  const dice = (await readRoom(host, code)).state.lastThrow.throw.dice.join(',');
  assert.equal(await faces(host), dice);
  await context.close();
});

test('連打しても1投だけ', async () => {
  const { host, context, code, kids } = await setupMatch();
  const kid = kids[0].page;
  // 出目を固定: 親 4,4,4(4ゾロ) → 子 1,1,6(6の目)で親の勝ち
  await host.evaluate(() => { const seq = [0.5, 0.5, 0.5, 0.5, 0.3, 0.5, 0.1, 0.1, 0.9, 0.3]; Math.random = () => (seq.length ? seq.shift() : 0.5); });
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.evaluate(() => { const b = document.getElementById('listener-roll'); for (let i = 0; i < 5; i++) b.click(); });
  await kid.waitForTimeout(900);
  const room = await readRoom(host, code);
  assert.equal(room.state.phase, 'result');
  const kidSide = Object.values(room.state.match.kids)[0];
  assert.equal(kidSide.throws.length, 1);
  assert.deepEqual(kidSide.throws[0].dice, [1, 1, 6]);
  await context.close();
});

test('手番でない人の要求は捨てる', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']]);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  const before = await readRoom(host, code);
  // 2人目(手番でない)が actions に直接 roll を書く(mock の通信をまねる)
  await kids[1].page.evaluate((c) => {
    const uid = sessionStorage.getItem('chinchiro.uid');
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].actions = { [uid]: { type: 'roll', at: Date.now() } };
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, code);
  await host.waitForTimeout(600);
  const after = await readRoom(host, code);
  assert.equal(after.state.seq, before.state.seq, 'state は変わらない');
  assert.equal(after.actions, undefined, '要求は消される');
  await context.close();
});

test('引き分けなら「もう一度!」と出て親の番に戻る', async () => {
  const { host, context, code, kids } = await setupMatch();
  const kid = kids[0].page;
  await host.evaluate(() => { Math.random = () => 0.5; }); // 出目は毎回 4,4,4(4ゾロ)
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await host.locator('.arena .center .status').filter({ hasText: 'もう一度' }).waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.equal(room.state.phase, 'parent');
  assert.equal(room.state.match.round, 2);
  assert.equal(room.state.match.parent.throws, undefined, '同期先は空配列を保存しない(読み戻し時に補う)');
  await context.close();
});

test('次の挑戦者で列の次の人と対戦', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']]);
  await host.click('#start-match');
  await playUntilResult(host, kids[0].page, code);
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  await host.click('#next-match');
  await host.locator('#start-match').waitFor({ state: 'visible', ...T });
  await host.click('#start-match');
  await host.locator('.fighter.child .fname').filter({ hasText: 'たろ' }).waitFor({ state: 'visible', ...T });
  assert.equal((await readRoom(host, code)).state.match.uids[0], await kids[1].page.evaluate(() => sessionStorage.getItem('chinchiro.uid')));
  await kids[1].page.locator('#my-status').filter({ hasText: '親が振っています' }).waitFor({ state: 'visible', ...T });
  await kids[0].page.locator('#requeue').waitFor({ state: 'visible', ...T });
  await context.close();
});

// ---------- 代わりに振る・復帰・ランキング・飲みモード・閉じる ----------
const FIX_PARENT_4ZORO_CHILD_6ME = '[0.5, 0.5, 0.5, 0.5, 0.3, 0.5, 0.1, 0.1, 0.9, 0.3]';   // 親 4ゾロ → 子 1,1,6(親の勝ち ×3)
const FIX_PARENT_2ME_CHILD_4ZORO = '[0.5, 0.7, 0.7, 0.2, 0.3, 0.5, 0.5, 0.5, 0.5, 0.3]';   // 親 5,5,2 → 子 4ゾロ(子の勝ち ×3)
const fixDice = (page, seqText) => page.evaluate((txt) => { const seq = JSON.parse(txt); Math.random = () => (seq.length ? seq.shift() : 0.5); }, seqText);

test('代わりに振る: 子が反応しないと親機にボタンが出て、押すと子の投げとして進む', async () => {
  const { host, context, code } = await setupMatch([['うさ', 'kappa']], {}, '&proxy=500');
  await fixDice(host, FIX_PARENT_4ZORO_CHILD_6ME);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#roll-for-child').waitFor({ state: 'visible', ...T });
  await host.click('#roll-for-child');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.equal(room.state.phase, 'result');
  assert.deepEqual(Object.values(room.state.match.kids)[0].throws[0].dice, [1, 1, 6]);
  assert.equal(room.state.result.winner, 'parent');
  await context.close();
});

test('親機が再読み込みしても続きから: 子の番の途中で reload → 同じ部屋・同じ phase で続行できる', async () => {
  const { host, context, code, kids } = await setupMatch();
  await fixDice(host, FIX_PARENT_4ZORO_CHILD_6ME);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await host.reload();
  await host.locator('#screen-host').waitFor({ state: 'visible', ...T });
  assert.equal((await host.locator('#room-code').innerText()).trim(), code);
  assert.ok((await host.locator('.arena .center .status').innerText()).includes('うさ さんの番'));
  assert.equal(await host.locator('#host-roll').evaluate((e) => e.hidden), true);
  await fixDice(host, '[0.5, 0.1, 0.1, 0.9, 0.3]');
  await kids[0].page.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  assert.equal((await readRoom(host, code)).state.phase, 'result');
  await context.close();
});

test('リスナーが再読み込みしても自分の画面に戻る', async () => {
  const { context, kids } = await setupMatch();
  const kid = kids[0].page;
  await kid.reload();
  await kid.locator('#screen-listener').waitFor({ state: 'visible', ...T });
  assert.match(await kid.locator('#my-status').innerText(), /1 番目/);
  assert.ok((await kid.locator('#my-record').innerText()).includes('うさ'));
  await context.close();
});

test('ランキング: 点数順に並び、非表示の人は出ない', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['かくれ', 'inu']]);
  await host.locator('#queue .queue-row').nth(1).locator('[data-act="hide"]').click();
  await host.locator('#queue .queue-row .qname').filter({ hasText: '？？？' }).waitFor({ state: 'attached', ...T });
  await fixDice(host, FIX_PARENT_2ME_CHILD_4ZORO);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kids[0].page.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  const rows = await host.locator('#ranking .rank-row2').allInnerTexts();
  assert.equal(rows.length, 2, 'うさ と配信者だけ(非表示の人は出ない)');
  assert.ok(rows[0].includes('うさ') && rows[0].includes('130点'), rows[0]);
  assert.ok(rows[1].includes('配信者') && rows[1].includes('70点'), rows[1]);
  await context.close();
});

test('飲みモード: 結果に「1口 × 3」と出て累計が増える', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa']], { mode: 'drink', drink: 'sip' });
  await fixDice(host, FIX_PARENT_2ME_CHILD_4ZORO);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kids[0].page.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('.arena .center .drink').innerText()).includes('1口 × 3'));
  assert.ok((await host.locator('#host-record').innerText()).includes('飲んだ 1口 × 3'));
  assert.ok(!(await host.locator('#host-record').innerText()).includes('点'), '飲みモードでは点数を出さない');
  assert.ok((await kids[0].page.locator('.arena .center .drink').innerText()).includes('1口 × 3'));
  await context.close();
});

test('部屋を閉じるとリスナーに「終了しました」', async () => {
  const { host, context, kids } = await setupMatch();
  host.on('dialog', (d) => d.accept());
  await host.click('#close-room');
  await kids[0].page.locator('#screen-closed').waitFor({ state: 'visible', ...T });
  await host.locator('#screen-host-entry').waitFor({ state: 'visible', ...T });
  await context.close();
});

// ---------- 本番モードの配線 ----------
test('設定が無いまま本番モードで開くと、Firebase の準備手順への案内が出てページエラーにならない', async () => {
  const { page, context, errors } = await newPage(null, 'index.html');
  await page.locator('#screen-setup-needed').waitFor({ state: 'visible', ...T });
  assert.ok((await page.locator('#screen-setup-needed').innerText()).includes('firebase-config.js'));
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- レビュー後の修正 ----------
test('荒らし対策: char にプロトタイプ名(__defineGetter__)を書かれても親機の描画が止まらない', async () => {
  const { host, context, errors, code, kids } = await setupMatch([['うさ', 'kappa']]);
  await kids[0].page.evaluate((c) => {
    const uid = sessionStorage.getItem('chinchiro.uid');
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].players[uid].char = '__defineGetter__';
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, code);
  await host.waitForTimeout(400);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#queue .queue-row').count(), 0);
  assert.ok(!(await host.locator('#screen-host .arena').innerHTML()).includes('[object Object]'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('非表示にした人の名前は、手番や勝敗の表示にも出ない', async () => {
  const { host, context, code, kids } = await setupMatch([['ひみつ', 'kappa']]);
  await host.locator('#queue .queue-row').first().locator('[data-act="hide"]').click();
  await host.locator('#queue .queue-row .qname').filter({ hasText: '？？？' }).waitFor({ state: 'attached', ...T });
  await fixDice(host, FIX_PARENT_2ME_CHILD_4ZORO);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  let status = await host.locator('.arena .center .status').innerText();
  assert.ok(!status.includes('ひみつ') && status.includes('？？？'), status);
  await kids[0].page.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  const center = await host.locator('#screen-host .arena .center').innerText(); // 結果は勝者名・理由・支払いに出る
  assert.ok(!center.includes('ひみつ') && center.includes('？？？'), center);
  assert.ok(!(await host.locator('#screen-host .arena').innerText()).includes('ひみつ'));
  await context.close();
});

test('対決スタートの二度押しでも、先頭の人との対戦が上書きされない', async () => {
  const { host, context, code, kids } = await setupMatch([['いちばん', 'kappa'], ['にばん', 'akaoni']]);
  const first = await kids[0].page.evaluate(() => sessionStorage.getItem('chinchiro.uid'));
  await host.evaluate(() => { const b = document.getElementById('start-match'); b.click(); b.click(); b.click(); });
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.waitForTimeout(500);
  const room = await readRoom(host, code);
  assert.deepEqual(room.state.match.uids, [first]);
  assert.equal(Object.keys(room.queue).length, 1, '2人目は列に残る');
  await context.close();
});

test('表示専用画面は音を出さない(親機は出す)', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  assert.equal(await host.locator('#stage-overlay').getAttribute('data-muted'), 'false');
  const stagePage = await context.newPage();
  await stagePage.goto(`${url}/index.html?mock=1&room=${code}&stage=1`);
  await stagePage.locator('#screen-stage').waitFor({ state: 'visible', ...T });
  assert.equal(await stagePage.locator('#stage-overlay').getAttribute('data-muted'), 'true');
  await context.close();
});

test('同じブラウザで親機を2つ開くと、2つ目は親機にならず案内が出る', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1&shareduid=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const second = await context.newPage();
  await second.goto(`${url}/index.html?mock=1&shareduid=1`);
  await second.locator('#screen-host-busy').waitFor({ state: 'visible', ...T });
  assert.ok((await second.locator('#screen-host-busy').innerText()).includes(code));
  assert.equal(await host.locator('#screen-host').evaluate((e) => e.hidden), false, '1つ目はそのまま親機');
  await context.close();
});

test('音のロック解除: unlock() で AudioContext が作られる(iOS 対策)', async () => {
  const { page, context } = await newPage(null, 'index.html?mock=1');
  const r = await page.evaluate(() => { const s = ChinchiroAnim.createSounds(); const before = s.unlocked; s.unlock(); return [before, s.unlocked]; });
  assert.deepEqual(r, [false, true]);
  await context.close();
});

test('QR が描けないときは参加URLを大きく出す', async () => {
  const { page, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  await createRoom(page);
  assert.equal(await page.locator('#qr').evaluate((e) => e.hidden), true);
  assert.ok(await page.locator('#join-url.big').isVisible());
  await context.close();
});

// ---------- 先送りしていた小さな改善 ----------
test('結果が出ると紙吹雪が舞い、次の挑戦者で消える', async () => {
  const { host, context, code, kids } = await setupMatch();
  await fixDice(host, FIX_PARENT_2ME_CHILD_4ZORO);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kids[0].page.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  await host.locator('#confetti:not([hidden])').waitFor({ state: 'attached', ...T });
  assert.ok((await host.locator('#confetti i').count()) > 10);
  await kids[0].page.locator('#confetti:not([hidden])').waitFor({ state: 'attached', ...T });
  await host.click('#next-match');
  await host.locator('#confetti[hidden]').waitFor({ state: 'attached', ...T });
  await context.close();
});

test('ランキング: 上位10人のほかに配信者が常に出る', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  await host.evaluate((c) => {
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].players = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, { name: `人${i}`, char: 'kappa', joinedAt: 1, online: true, points: 200 + i }]));
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, code);
  await host.locator('#ranking .rank-row2').nth(10).waitFor({ state: 'attached', ...T });
  const rows = await host.locator('#ranking .rank-row2').allInnerTexts();
  assert.equal(rows.length, 11);
  assert.ok(rows[0].includes('人11'));
  assert.ok(rows[10].includes('配信者') && rows[10].includes('100点'), rows[10]);
  await context.close();
});

test('?room= が不正な形なら「部屋が見つかりません」', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?mock=1&room=../x');
  await page.locator('#screen-notfound').waitFor({ state: 'visible', ...T });
  assert.deepEqual(errors, []);
  await context.close();
});

test('リスナーのURLで接続に失敗したときは、設定の案内ではなく接続エラーを出す', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?room=ABCD');
  await page.locator('#screen-connect-failed').waitFor({ state: 'visible', ...T });
  assert.ok(!(await page.locator('#screen-connect-failed').innerText()).includes('firebase-config.js'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('壊れた出目の「?」は対戦中でも少しのあいだ表示される', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const { page: kid } = await openListener(context, code);
  await kid.locator('#screen-join').waitFor({ state: 'visible', ...T });
  await kid.click('#join-watch');
  await kid.locator('#screen-listener').waitFor({ state: 'visible', ...T });
  await host.evaluate((c) => {
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].state.seq = 5;
    db.rooms[c].state.lastThrow = { by: 'parent', seq: 5, throw: { dice: [9, 0, 'x'], seed: 1, shonben: false, at: 1 } };
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, code);
  await kid.locator('#stage .result-stamp[data-hand="invalid"]').waitFor({ state: 'visible', ...T });
  await kid.waitForTimeout(400);
  assert.equal(await kid.locator('#stage-overlay').evaluate((e) => e.hidden), false, '400ms 後もまだ表示されている');
  await kid.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', ...T });
  await context.close();
});

test('リスナーが振ると、親機の返事が来るまで手の中で振る演出が出て、来なければ案内が出る', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const { page: kid } = await openListener(context, code, '&waitms=600');
  await kid.locator('#screen-join').waitFor({ state: 'visible', ...T });
  await kid.locator('#join-name').fill('まつ');
  await kid.click('#join-challenge');
  await kid.locator('#screen-listener').waitFor({ state: 'visible', ...T });
  const uid = await kid.evaluate(() => sessionStorage.getItem('chinchiro.uid'));
  await host.close(); // 親機がいない
  await kid.evaluate(([c, u]) => {
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].state = { seq: 2, watched: 2, phase: 'child', match: { childUid: u, round: 1, parent: { throws: [{ dice: [2, 2, 5], seed: 1, shonben: false, hand: { type: 'me', value: 5, mult: 1, label: '5の目', lose: false, rank: 105 }, at: 1 }], hand: { type: 'me', value: 5, mult: 1, label: '5の目', lose: false, rank: 105 }, done: true }, child: { done: false } }, host: { points: 100, wins: 0, losses: 0, drinks: 0 } };
    delete db.rooms[c].queue;
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, [code, uid]);
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await kid.locator('#stage-overlay:not([hidden]) .hand.rattle').waitFor({ state: 'visible', ...T });
  assert.ok((await kid.locator('#stage .bubble').innerText()).includes('振っています'));
  await kid.locator('#my-status').filter({ hasText: '配信者の画面を待っています' }).waitFor({ state: 'visible', ...T });
  await kid.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', ...T });
  await context.close();
});

test('countUp: 数字が最終値まで動く', async () => {
  const { page, context } = await newPage(null, 'index.html?mock=1');
  const r = await page.evaluate(async () => {
    const el = document.createElement('span'); document.body.appendChild(el);
    ChinchiroAnim.countUp(el, 100, 130, 300);
    const mid = el.textContent;
    await new Promise((r) => setTimeout(r, 600));
    return [mid, el.textContent];
  });
  assert.notEqual(r[0], '130');
  assert.equal(r[1], '130');
  await context.close();
});

test('描画: 内容が変わらない更新では対戦の場を作り直さない(勝者の跳ねが続く)', async () => {
  const { host, context, code, kids } = await setupMatch();
  await fixDice(host, FIX_PARENT_2ME_CHILD_4ZORO);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kids[0].page.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  const handle = await host.locator('#screen-host .fighter.winner').elementHandle();
  await injectPresence(host, code, 3);
  await host.evaluate((c) => { const db = JSON.parse(localStorage.getItem('chinchiro.mock.db')); new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db }); }, code);
  await host.waitForTimeout(300);
  assert.equal(await handle.evaluate((e) => e.isConnected), true);
  await context.close();
});

// ---------- 音・先バレ防止・派手さ ----------
test('役が出たら声で読み上げる(読み上げ機能に渡す文言)', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.setDefaultTimeout(T.timeout);
  await context.addInitScript(() => { window.__spoken = []; window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); }; });
  const page = await context.newPage();
  await page.goto(`${url}/index.html?demo=1&dice=1,1,1&seed=3&skip=1`);
  await page.locator('#stage .result-stamp[data-hand="pinzoro"]').waitFor({ state: 'visible', ...T });
  await page.waitForTimeout(600);
  const spoken = await page.evaluate(() => window.__spoken);
  assert.ok(spoken.some((t) => t.includes('ピンゾロ')), JSON.stringify(spoken));
  await context.close();
});

test('サイコロが止まるまで、役・勝敗・点数は画面に出ない', async () => {
  // quick なし(本物の時間で動かす)
  const { page: host, context } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const { page: kid } = await openListener(context, code);
  await kid.locator('#join-name').fill('うさ');
  await kid.click('#join-challenge');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await fixDice(host, FIX_PARENT_2ME_CHILD_4ZORO);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#stage-overlay:not([hidden])').waitFor({ state: 'attached', ...T });
  // 親の投げの最中: 役はまだ出ない
  assert.equal(await host.locator('#screen-host .fighter.host .fhand').innerText(), '');
  assert.ok(!(await host.locator('#screen-host .arena .center .status').innerText()).includes('うさ さんの番'));
  await host.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 15000 });
  assert.ok((await host.locator('#screen-host .fighter.host .fhand').innerText()).includes('2の目'));
  // 子の投げの最中: 勝敗・点数はまだ出ない
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await kid.locator('#stage-overlay:not([hidden]) .cube').first().waitFor({ state: 'visible', ...T });
  assert.ok(!(await kid.locator('#my-status').innerText()).includes('勝ち'));
  assert.ok((await kid.locator('#my-record').innerText()).includes('100'));
  assert.ok(!(await host.locator('#screen-host .arena .center').innerText()).includes('×3'));
  assert.ok((await host.locator('#ranking').innerText()).includes('100点'));
  assert.equal(await host.locator('#confetti').evaluate((e) => e.hidden), true);
  await kid.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 15000 });
  await kid.locator('#my-status').filter({ hasText: '勝ち' }).waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('#screen-host .arena .center').innerText()).includes('×3'));
  await host.locator('#confetti:not([hidden])').waitFor({ state: 'attached', ...T });
  await context.close();
});

test('派手さ: 着地のたびに砂煙が出て、最後の1個はズームする', async () => {
  const { page, context } = await newPage(null, 'index.html?demo=1&dice=2,2,5&seed=7');
  await page.locator('#stage .table.zoom').waitFor({ state: 'attached', timeout: 10000 });
  await page.locator('#stage .result-stamp[data-hand="me"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.ok((await page.locator('#stage .fx-layer .dust').count()) >= 6, '砂煙');
  await context.close();
});

test('音声ファイルがあればそれを再生し、無ければ読み上げに切り替える', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.setDefaultTimeout(T.timeout);
  await context.addInitScript(() => {
    window.__spoken = []; window.__played = [];
    window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); };
    window.Audio = class {
      constructor(src) { this.src = src; this.listeners = {}; }
      addEventListener(k, f) { this.listeners[k] = f; }
      play() { window.__played.push(this.src); return Promise.resolve(); }
    };
  });
  const page = await context.newPage();
  await page.goto(`${url}/index.html?mock=1`);
  const r = await page.evaluate(async () => {
    const s = ChinchiroAnim.createSounds({ voiceFiles: { pinzoro: 'voice/pinzoro.mp3' } });
    s.voice('ピンゾロ！', 'pinzoro');
    s.voice('シゴロ！', 'shigoro');
    await new Promise((r) => setTimeout(r, 50));
    return { played: window.__played, spoken: window.__spoken };
  });
  assert.deepEqual(r.played, ['voice/pinzoro.mp3']);
  assert.deepEqual(r.spoken, ['シゴロ！']);
  await context.close();
});

test('voice/ に音声ファイルがあれば起動時に見つけて、その役のコールに使う', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.setDefaultTimeout(T.timeout);
  await context.route('**/firebase-config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'window.FIREBASE_CONFIG = null;' }));
  await context.route('**/voice/shigoro.m4a', (route) => route.fulfill({ status: 200, contentType: 'audio/mp4', body: '' }));
  await context.addInitScript(() => {
    window.__spoken = []; window.__played = [];
    window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); };
    window.Audio = class {
      constructor() { this.src = ''; this.dataset = {}; }
      addEventListener() {}
      play() { window.__played.push(this.src); return Promise.resolve(); }
    };
  });
  const page = await context.newPage();
  await page.goto(`${url}/index.html?demo=1&dice=4,5,6&seed=7&skip=1`);
  await page.locator('#stage .result-stamp[data-hand="shigoro"]').waitFor({ state: 'visible', ...T });
  await page.waitForFunction(() => window.__played.includes('voice/shigoro.m4a'), null, { timeout: 5000 });
  assert.deepEqual(await page.evaluate(() => window.__spoken), []);
  await context.close();
});

// ---------- 持ち点 ----------
test('持ち点: 300 を選んで部屋を作ると、親の成績・参加者・ランキングが 300 点から', async () => {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1&quick=1', { width: 1280, height: 720 });
  await host.locator('#host-name').fill('親');
  await host.locator('#start-choices .choice[data-start="300"]').click();
  await host.locator('#create-room').click();
  await host.locator('#room-code').waitFor(T);
  assert.ok((await host.locator('#host-record').innerText()).includes('300点'));
  const code = (await host.locator('#room-code').innerText()).trim();
  assert.equal((await readRoom(host, code)).settings.startPoints, 300);
  const { page: kid } = await joinAs(context, code, 'たろう');
  await kid.locator('#my-record').waitFor(T);
  assert.ok((await kid.locator('#my-record').innerText()).includes('300点'));
  await host.locator('#queue .queue-row').first().waitFor(T);
  assert.ok((await host.locator('#queue').innerText()).includes('300点'));
  assert.ok((await host.locator('#ranking').innerText()).includes('300点'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('持ち点: 自由入力は 1〜99999 の整数だけ。空・0・負・小数・大きすぎは 100', async () => {
  for (const [typed, want] of [['777', '777点'], ['0', '100点'], ['-5', '100点'], ['12.5', '100点'], ['', '100点'], ['123456', '100点']]) {
    const { page: host, context } = await newPage(null, 'index.html?mock=1&quick=1');
    await host.locator('#start-choices .choice[data-start="custom"]').click();
    await host.locator('#start-custom').waitFor({ state: 'visible', ...T });
    await host.locator('#start-custom').fill(typed);
    await host.locator('#create-room').click();
    await host.locator('#room-code').waitFor(T);
    assert.ok((await host.locator('#host-record').innerText()).includes(want), `${typed} → ${want}`);
    await context.close();
  }
});

test('持ち点が未設定の古い部屋は 100 点として表示される', async () => {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1&quick=1', { width: 1280, height: 720 });
  await host.locator('#start-choices .choice[data-start="1000"]').click();
  const code = await createRoom(host);
  assert.ok((await host.locator('#host-record').innerText()).includes('1000点'));
  // 旧バージョンの部屋の形にする(startPoints も log も host.points も無い)
  await host.evaluate((c) => {
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    delete db.rooms[c].settings.startPoints; delete db.rooms[c].state.log; delete db.rooms[c].state.host;
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
  }, code);
  await host.reload();
  await host.locator('#screen-host').waitFor({ state: 'visible', ...T });
  await host.locator('#host-record').waitFor(T);
  assert.ok((await host.locator('#host-record').innerText()).includes('100点'));
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- ルール表・履歴 ----------
/** 出目を指定した Math.random の列(fixDice 用): 各投げ = [ションベン判定, 目×3, seed]。 */
const diceSeq = (...throws) => JSON.stringify(throws.flatMap((d) => [0.5, ...d.map((x) => (x - 0.5) / 6), 0.5]));

test('ルール表: 親機とスマホで開いて閉じられ、役・倍率・この部屋の持ち点が書いてある', async () => {
  const { host, kids, context, errors } = await setupMatch([['うさ', 'kappa']], { start: '300' });
  const kid = kids[0].page;
  await host.locator('#rules-btn').click();
  await host.locator('#rules:not([hidden])').waitFor(T);
  const text = await host.locator('#rules-body').innerText();
  for (const s of ['ピンゾロ', '×5', 'ヒフミ', '持ち点 300', '1戦 10点']) assert.ok(text.includes(s), s);
  await host.keyboard.press('Escape');
  await host.locator('#rules[hidden]').waitFor({ state: 'attached', ...T });
  await kid.locator('#rules-btn-l').click();
  await kid.locator('#rules:not([hidden])').waitFor(T);
  assert.ok((await kid.locator('#rules-body').innerText()).includes('シゴロ'));
  await kid.locator('#rules-close').click();
  await kid.locator('#rules[hidden]').waitFor({ state: 'attached', ...T });
  // 背景タップでも閉じる
  await kid.locator('#rules-btn-l').click();
  await kid.locator('#rules:not([hidden])').waitFor(T);
  await kid.locator('#rules').click({ position: { x: 5, y: 5 } });
  await kid.locator('#rules[hidden]').waitFor({ state: 'attached', ...T });
  assert.deepEqual(errors, []);
  await context.close();
});

test('ルール表: 参加画面(名前入力)からも開け、その部屋の設定(持ち点・単位)が出る', async () => {
  const { page: host, context } = await newPage(null, 'index.html?mock=1&quick=1', { width: 1280, height: 720 });
  const code = await createRoom(host, { start: '300', unit: '20' });
  const { page } = await openListener(context, code, '&quick=1');
  await page.locator('#screen-join').waitFor({ state: 'visible', ...T });
  await page.locator('#rules-link').click();
  await page.locator('#rules:not([hidden])').waitFor(T);
  const text = await page.locator('#rules-body').innerText();
  for (const t of ['ピンゾロ', '持ち点 300', '1戦 20点']) assert.ok(text.includes(t), t);
  await context.close();
});

test('履歴: 対戦中はアリーナに各側の投げが並び、決着すると両画面の「対戦の記録」に1行出る', async () => {
  const { host, kids, context, code, errors } = await setupMatch();
  const kid = kids[0].page;
  await fixDice(host, diceSeq([2, 4, 6], [4, 4, 6], [1, 2, 3]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('.fighter.host .throws .throw').first().waitFor({ state: 'visible', ...T });
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('.fighter.host .throws .throw').nth(1).waitFor({ state: 'visible', ...T });
  const th = await host.locator('.fighter.host .throws').innerText();
  assert.ok(th.includes('目なし') && th.includes('6の目'), th);
  assert.equal(await host.locator('.fighter.host .throws .mdice[data-n="4"]').count(), 3);
  assert.ok((await host.locator('#screen-host [data-ref="log"]').innerText()).includes('まだ対戦がありません'));
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await host.locator('#screen-host [data-ref="log"] .log-row').first().waitFor({ state: 'visible', ...T });
  const row = await host.locator('#screen-host [data-ref="log"]').innerText();
  for (const s of ['#1', '6の目', 'うさ', 'ヒフミ', '親の勝ち', '×2', '+20点']) assert.ok(row.includes(s), s);
  await kid.locator('#screen-listener [data-ref="log"] .log-row.mine').waitFor({ state: 'visible', ...T });
  assert.ok((await kid.locator('.fighter.child .throws').innerText()).includes('ヒフミ'));
  assert.ok((await host.locator('#screen-host [data-ref="legend"]').innerText()).includes('ピンゾロ ×5'));
  assert.equal((await readRoom(host, code)).state.log.length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('履歴: 非表示にした人は記録でも？？？', async () => {
  const { host, kids, context } = await setupMatch();
  const kid = kids[0].page;
  await host.locator('#queue .queue-row').first().locator('[data-act="hide"]').click();
  await host.locator('#queue .queue-row .qname').filter({ hasText: '？？？' }).waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([1, 2, 3]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#screen-host [data-ref="log"] .log-row').first().waitFor({ state: 'visible', ...T });
  const row = await host.locator('#screen-host [data-ref="log"]').innerText();
  assert.ok(row.includes('？？？') && !row.includes('うさ'), row);
  assert.ok(row.includes('(振らず)') && row.includes('-20点'));
  await kid.locator('#screen-listener [data-ref="log"] .log-row').first().waitFor({ state: 'visible', ...T });
  await context.close();
});

// ---------- 音の確実化(AudioContext と Audio を差し替えて振る舞いを見る) ----------
const FAKE_AUDIO = () => {
  window.__resumes = 0; window.__started = 0; window.__allow = false; window.__played = []; window.__audios = [];
  const node = () => { const n = { connect() { return n; }, start() { window.__started++; }, stop() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, buffer: null, type: '', Q: { value: 0 } }; return n; };
  window.AudioContext = class {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 48000; this.destination = {}; this._cbs = []; window.__ctx = this; }
    resume() { window.__resumes++; return new Promise((r) => { if (window.__allow) { this.state = 'running'; this._cbs.forEach((f) => f()); r(); } }); }
    addEventListener(k, f) { if (k === 'statechange') this._cbs.push(f); }
    createBuffer() { return { getChannelData() { return new Float32Array(16); } }; }
    createBufferSource() { return node(); } createOscillator() { return node(); } createGain() { return node(); } createBiquadFilter() { return node(); }
  };
  window.webkitAudioContext = window.AudioContext;
  window.Audio = class {
    constructor(src) { this.src = src || ''; this.paused = true; this.loop = false; this.dataset = {}; window.__audios.push(this); }
    addEventListener() {} setAttribute() {}
    play() { this.paused = false; window.__played.push({ src: this.src, loop: this.loop }); return Promise.resolve(); }
    pause() { this.paused = true; }
  };
};
const loopPlays = (page) => page.evaluate(() => window.__played.filter((p) => p.loop && String(p.src).startsWith('data:audio/wav')).length);

test('音: まだ触っていない(suspended)間は resume を試し、300ms 以内に running にならなければその音は捨てる', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(FAKE_AUDIO);
  const page = await context.newPage();
  await page.goto(`${url}/index.html?mock=1`);
  const r1 = await page.evaluate(async () => {
    const s = ChinchiroAnim.createSounds(); window.__s = s;
    s.clack();
    await new Promise((r) => setTimeout(r, 450));
    return { resumes: window.__resumes, started: window.__started, ready: s.ready };
  });
  assert.ok(r1.resumes >= 1, 'resume を試す');
  assert.equal(r1.started, 0, '鳴らせないときは捨てる');
  assert.equal(r1.ready, false);
  const r2 = await page.evaluate(async () => {
    window.__allow = true;
    window.__s.clack();
    await new Promise((r) => setTimeout(r, 100));
    return { started: window.__started, ready: window.__s.ready };
  });
  assert.ok(r2.started >= 1, '許可されたら鳴る');
  assert.equal(r2.ready, true);
  await context.close();
});

test('音: 親機は最初のタップで無音ループが回り、AudioContext が running になるとバッジが消える', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(FAKE_AUDIO);
  const { page: host } = await newPage(context, 'index.html?mock=1&quick=1');
  await createRoom(host);
  await host.locator('#audio-badge:not([hidden])').waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('#audio-badge').innerText()).includes('タップで音をオン'));
  await host.evaluate(() => { window.__allow = true; });
  await host.mouse.click(600, 600);
  await host.locator('#audio-badge[hidden]').waitFor({ state: 'attached', ...T });
  assert.ok((await loopPlays(host)) >= 1, '無音ループ');
  await context.close();
});

test('音: スマホは自分の対戦中だけ無音ループが回り、決着したら止まる', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(FAKE_AUDIO);
  const { page: host } = await newPage(context, 'index.html?mock=1&quick=1');
  const code = await createRoom(host);
  const { page: kid } = await joinAs(context, code, 'うさ');
  await kid.evaluate(() => { window.__allow = true; });
  await kid.mouse.click(200, 700);
  await kid.waitForTimeout(100);
  assert.equal(await loopPlays(kid), 0, '見ているだけの間は回さない');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([4, 4, 6], [1, 2, 3]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  // スマホ側は演出を省かないので、決着の投げの演出と結果シーンを見終わるまで待つ
  await kid.locator('#screen-listener [data-ref="log"] .log-row').first().waitFor({ state: 'visible', timeout: 25000 });
  assert.ok((await loopPlays(kid)) >= 1, '自分の対戦中に回る');
  assert.equal(await kid.evaluate(() => window.__audios.find((a) => a.loop).paused), false, '結果を見ている間はまだ回る');
  await host.click('#next-match');
  await kid.locator('#requeue').waitFor({ state: 'visible', ...T });
  assert.equal(await kid.evaluate(() => window.__audios.find((a) => a.loop).paused), true, '決着したら止まる');
  await context.close();
});

test('音: 表示専用(stage=1)にはバッジが出ず、ループも回らない', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(FAKE_AUDIO);
  const { page: host } = await newPage(context, 'index.html?mock=1&quick=1');
  const code = await createRoom(host);
  const stagePage = await context.newPage();
  await stagePage.goto(`${url}/index.html?mock=1&room=${code}&stage=1`);
  await stagePage.locator('#screen-stage').waitFor({ state: 'visible', ...T });
  await stagePage.evaluate(() => { window.__allow = true; });
  await stagePage.mouse.click(600, 600);
  await stagePage.waitForTimeout(100);
  assert.equal(await stagePage.locator('#audio-badge').evaluate((e) => e.hidden), true);
  assert.equal(await loopPlays(stagePage), 0);
  await context.close();
});

// ---------- リーチ演出 ----------
test('リーチ: 1,1,1 を reach=3 で投げると「ピンゾロリーチ」「激アツ」「あと 1 で ピンゾロ ×5」のカットインと暗転・ズームの後に、7秒以上溜めてピンゾロ', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=1,1,1&seed=7&reach=3');
  await page.locator('#stage .cutin').waitFor({ state: 'visible', timeout: 10000 });
  const t0 = Date.now();
  const cut = await page.locator('#stage .cutin').innerText();
  for (const t of ['激アツ', 'ピンゾロリーチ', 'ピンゾロ ×5']) assert.ok(cut.includes(t), cut);
  assert.equal(await page.locator('#stage .cutin .cdie[data-n="1"]').count(), 1, '何が出ればよいかサイコロで見せる');
  assert.ok(await page.locator('#stage .table.kind-pinzoro').count(), '役ごとの色');
  assert.equal(await page.locator('#stage .table.reach.zoom.reach-l3').count(), 1);
  assert.equal(await page.locator('#stage .cube.hold').count(), 1);
  assert.equal(await page.locator('#stage .result-stamp').innerText(), ''); // 溜め中は結果なし
  await page.locator('#stage .result-stamp[data-hand="pinzoro"]').waitFor({ state: 'visible', timeout: 16000 });
  assert.ok(Date.now() - t0 >= 7000, '激アツ×ピンゾロのリーチは長く溜める: ' + (Date.now() - t0));
  assert.equal(await page.locator('#stage .table.reach').count(), 0);
  assert.equal(await page.locator('#stage .cube.hold').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('リーチ: 1,2,3 を reach=2 で投げると「大ピンチ」「ヒフミ」の後にヒフミ', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=1,2,3&seed=7&reach=2');
  await page.locator('#stage .cutin').waitFor({ state: 'visible', timeout: 10000 });
  const cut = await page.locator('#stage .cutin').innerText();
  assert.ok(cut.includes('大ピンチ') && cut.includes('ヒフミ'), cut);
  assert.equal(await page.locator('#stage .cutin .cdie').count(), 1);
  assert.equal(await page.locator('#stage .table.reach.pinch').count(), 1);
  await page.locator('#stage .result-stamp[data-hand="hifumi"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('リーチ: 溜め中にタップすると即結果で、カットイン・暗転・溜めが残らない', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=1,1,1&seed=7&reach=3');
  await page.locator('#stage .cutin').waitFor({ state: 'visible', timeout: 10000 });
  // 激アツ中は画面が揺れている(要素が動き続ける)ので、座標でタップする
  const box = await page.locator('#stage').boundingBox();
  const t0 = Date.now();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.locator('#stage .result-stamp[data-hand="pinzoro"]').waitFor({ state: 'visible', ...T });
  assert.ok(Date.now() - t0 < 1500, 'すぐ結果');
  assert.equal(await page.locator('#stage .cutin').count(), 0);
  assert.equal(await page.locator('#stage .table.reach').count(), 0);
  assert.equal(await page.locator('#stage .cube.hold').count(), 0);
  // 続けて別の投げを始めても、前のリーチの残骸がない(play を直接呼ぶ)
  await page.evaluate(() => { ChinchiroDemo.stage.play({ dice: [3, 3, 5], seed: 5, shonben: false, hand: { type: 'me', value: 5 } }, { remaining: 0, forceReach: 1 }); });
  await page.locator('#stage .cutin').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.locator('#stage .cutin').count(), 1);
  assert.equal(await page.locator('#stage .cube').count(), 3);
  await page.locator('#stage .result-stamp[data-hand="me"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('リーチ: quick=1 と reach=0 ではリーチなし(.cutin が出ない)', async () => {
  const a = await newPage(null, 'index.html?demo=1&dice=1,1,1&seed=7&quick=1');
  await a.page.locator('#stage .result-stamp[data-hand="pinzoro"]').waitFor({ state: 'visible', timeout: 2500 }); // quick なら一瞬で結果
  assert.equal(await a.page.locator('#stage .cutin').count(), 0);
  await a.context.close();
  const b = await newPage(null, 'index.html?demo=1&dice=1,1,1&seed=7&reach=0');
  await b.page.locator('#stage .table.zoom').waitFor({ state: 'attached', timeout: 10000 });
  await b.page.locator('#stage .result-stamp[data-hand="pinzoro"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await b.page.locator('#stage .cutin').count(), 0);
  assert.deepEqual(b.errors, []);
  await b.context.close();
});

// ---------- 結果の派手さ ----------
test('派手さ: ピンゾロは金の光線・集中線・画面全体の金フラッシュ・粒子 60 個以上', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=1,1,1&seed=7&reach=0');
  await page.locator('#stage .result-stamp[data-hand="pinzoro"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.ok(await page.locator('#stage .fx-layer .rays.gold').count(), '光線');
  assert.ok(await page.locator('#stage .fx-layer .impact').count(), '集中線');
  assert.ok(await page.locator('#stage.bigwin-gold').count(), '画面全体の金フラッシュ');
  assert.ok((await page.locator('#stage .fx-layer .particle').count()) >= 60, '粒子');
  assert.deepEqual(errors, []);
  await context.close();
});

test('派手さ: ゾロ目は虹の光線、シゴロは青の光線', async () => {
  const a = await newPage(null, 'index.html?demo=1&dice=6,6,6&seed=7&reach=0');
  await a.page.locator('#stage .result-stamp[data-hand="zoro"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.ok(await a.page.locator('#stage .fx-layer .rays.rainbow').count());
  assert.ok(await a.page.locator('#stage .fx-layer .impact').count());
  await a.context.close();
  const b = await newPage(null, 'index.html?demo=1&dice=4,5,6&seed=7&reach=0');
  await b.page.locator('#stage .result-stamp[data-hand="shigoro"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.ok(await b.page.locator('#stage .fx-layer .rays.blue').count());
  await b.context.close();
});

test('派手さ: 投げ込みで光の筋が走り、砂煙は 8 個以上。リーチが外れた目はしょんぼり表示', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=3,3,5&seed=5&reach=1');
  await page.locator('#stage .fx-layer .streak').waitFor({ state: 'attached', timeout: 10000 });
  await page.locator('#stage .result-stamp[data-hand="me"]').waitFor({ state: 'visible', timeout: 12000 });
  assert.ok((await page.locator('#stage .fx-layer .dust').count()) >= 8, '砂煙');
  assert.equal(await page.locator('#stage .result-stamp[data-fail="1"]').count(), 1, 'リーチ外れ');
  assert.deepEqual(errors, []);
  await context.close();
});

test('音: 操作の外の unlock では読み上げを解錠済みにせず、<audio> の解錠に失敗したら次の操作でやり直す', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    window.__spoken = []; window.__played = []; window.__reject = true;
    window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); };
    window.Audio = class {
      constructor(src) { this.src = src || ''; this.dataset = {}; this.paused = true; this.loop = false; }
      addEventListener() {} setAttribute() {} removeAttribute(k) { if (k === 'src') this.src = ''; } pause() { this.paused = true; }
      play() { window.__played.push(this.src); if (window.__reject) return Promise.reject(new Error('NotAllowedError')); this.paused = false; return Promise.resolve(); }
    };
  });
  const page = await context.newPage();
  await page.goto(`${url}/index.html?mock=1`);
  const r = await page.evaluate(async () => {
    const wait = () => new Promise((r) => setTimeout(r, 20));
    const s = ChinchiroAnim.createSounds();
    s.unlock(false); await wait();                       // タブ復帰など、操作の外(play は拒否される)
    const afterNonGesture = { spoken: window.__spoken.length };
    s.unlock(); await wait();                            // 操作の中。まだ拒否 → 次でやり直せるように戻す
    window.__reject = false;
    s.unlock(); await wait();                            // 許可された操作 → 解錠
    s.unlock(); await wait();                            // 解錠済み → 増えない
    return { afterNonGesture, spoken: window.__spoken, played: window.__played.filter((x) => String(x).startsWith('data:audio/wav')).length };
  });
  assert.equal(r.afterNonGesture.spoken, 0, '操作の外では読み上げを解錠しない');
  assert.deepEqual(r.spoken, [' '], '操作の中で一度だけ');
  assert.equal(r.played, 3, '拒否された分はやり直し、解錠できたら増えない');
  await context.close();
});

test('音: 溜め中に reset() すると鼓動・唸りのタイマーも止まる', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(FAKE_AUDIO);
  await context.addInitScript(() => { window.__allow = true; });
  const page = await context.newPage();
  await page.goto(`${url}/index.html?demo=1&dice=1,2,3&seed=7&reach=2`);
  await page.locator('#stage .cutin').waitFor({ state: 'visible', timeout: 10000 });
  const r = await page.evaluate(async () => {
    ChinchiroDemo.stage.reset();
    await new Promise((r) => setTimeout(r, 250));
    const before = window.__started;
    await new Promise((r) => setTimeout(r, 1500));
    return { before, after: window.__started };
  });
  assert.equal(r.after, r.before, '唸りが続いている');
  await context.close();
});

// ---------- 目なしは負けではない / ドアップ ----------
test('目なし: 3投で役なしなら目なしになり子の番へ。両方目なしは引き分け、片方だけなら負け', async () => {
  const { host, kids, context, code, errors } = await setupMatch();
  const kid = kids[0].page;
  await fixDice(host, diceSeq([2, 4, 6], [1, 3, 5], [2, 3, 5], [1, 3, 5], [2, 4, 6], [2, 3, 5], [4, 4, 6], [1, 3, 5], [2, 4, 6], [2, 3, 5]));
  await host.click('#start-match');
  for (let i = 0; i < 3; i++) {
    await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
    await host.click('#host-roll');
    await host.locator('.fighter.host .throws .throw').nth(i).waitFor({ state: 'visible', ...T });
  }
  assert.equal(await phaseOf(host, code), 'child', '親が目なしでも子の番になる');
  assert.ok((await host.locator('.fighter.host .fhand').innerText()).includes('目なし'));
  assert.ok((await host.locator('#screen-host .arena .status').innerText()).includes('1/3'));
  for (let i = 0; i < 3; i++) {
    await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
    await kid.click('#listener-roll');
    await host.waitForTimeout(300);
  }
  await host.locator('#screen-host .arena .status').filter({ hasText: '引き分け' }).waitFor({ state: 'visible', ...T });
  assert.equal(await phaseOf(host, code), 'parent');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll'); // 6の目
  for (let i = 0; i < 3; i++) {
    await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
    await kid.click('#listener-roll');
    await host.waitForTimeout(300);
  }
  await host.locator('#screen-host [data-ref="log"] .log-row').first().waitFor({ state: 'visible', ...T });
  const row = await host.locator('#screen-host [data-ref="log"]').innerText();
  for (const t of ['6の目', '目なし', '親の勝ち', '+10点']) assert.ok(row.includes(t), t);
  assert.deepEqual(errors, []);
  await context.close();
});

test('ドアップ: リーチの溜め中は最後の1個が 2.5 倍以上に寄り、集中線(スピードライン)と画面の揺れが付く', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=1,1,1&seed=7&reach=3');
  await page.locator('#stage .cutin').waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(700); // ズームのトランジションが終わるまで
  const scale = await page.locator('#stage .table').evaluate((e) => { const m = getComputedStyle(e).transform.match(/matrix\(([^,]+),/); return m ? Number(m[1]) : 1; });
  assert.ok(scale >= 2.5, 'scale=' + scale);
  assert.ok(await page.locator('#stage .fx-layer .speedlines').count(), 'スピードライン');
  assert.ok(await page.locator('#stage.reaching.l3').count(), '画面の揺れ(l3)');
  await page.locator('#stage .result-stamp[data-hand="pinzoro"]').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.locator('#stage .fx-layer .speedlines').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- 対決スタートの演出 ----------
test('対決スタート: 両者のキャラと名前が左右から出て「VS」が叩き込まれ、終わると親の番になる(全端末)', async () => {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host, { name: 'おやま' });
  const { page: kid } = await joinAs(context, code, 'うさ', 'kappa');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await host.click('#start-match');
  await host.locator('#stage-overlay:not([hidden]) .intro').waitFor({ state: 'visible', ...T });
  const text = await host.locator('#stage .intro').innerText();
  for (const t of ['おやま', 'うさ', 'VS', '対決スタート']) assert.ok(text.includes(t), text);
  assert.equal(await host.locator('#stage .intro .fighter-card').count(), 2);
  await kid.locator('#stage-overlay:not([hidden]) .intro').waitFor({ state: 'visible', ...T });
  await host.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 8000 });
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#stage .intro').count(), 0, '終わったら消える');
  assert.deepEqual(errors, []);
  await context.close();
});

test('対決スタート: quick では一瞬で終わり、引き分けの再戦では出ない。デモ(intro=1)で確認できる', async () => {
  const { host, kids, context, code } = await setupMatch();
  const kid = kids[0].page;
  await fixDice(host, diceSeq([4, 4, 6], [6, 2, 2]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await host.locator('#screen-host .arena .status').filter({ hasText: '引き分け' }).waitFor({ state: 'visible', ...T });
  await host.waitForTimeout(300);
  assert.equal(await host.locator('#stage .intro').count(), 0, '再戦では出ない');
  assert.equal(await phaseOf(host, code), 'parent');
  await context.close();
  const d = await newPage(null, 'index.html?demo=1&intro=1');
  await d.page.locator('#stage .intro').waitFor({ state: 'visible', ...T });
  assert.ok((await d.page.locator('#stage .intro').innerText()).includes('VS'));
  await d.context.close();
});

test('音: 効果音の揺らぎは Math.random を使わない(出目の乱数を乱さない)', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(FAKE_AUDIO);
  await context.addInitScript(() => { window.__allow = true; });
  const page = await context.newPage();
  await page.goto(`${url}/index.html?mock=1`);
  const r = await page.evaluate(async () => {
    const s = ChinchiroAnim.createSounds();
    s.unlock();
    await new Promise((r) => setTimeout(r, 50));
    window.__rnd = 0; Math.random = () => { window.__rnd++; return 0.5; };
    s.clack(); s.rattle(120); s.whoosh(); s.boom(); s.hit();
    await new Promise((r) => setTimeout(r, 300));
    return { rnd: window.__rnd, started: window.__started };
  });
  assert.ok(r.started > 0, '音は鳴っている');
  assert.equal(r.rnd, 0, 'Math.random を呼ばない');
  await context.close();
});

// ---------- 結果シーン ----------
test('結果: 決着すると両者の出目と役を並べた結果シーンが出て、勝った側に WIN、下に支払い。アリーナにも大きく勝者と理由', async () => {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host, { name: 'おやま' });
  const { page: kid } = await joinAs(context, code, 'うさ', 'kappa');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([4, 4, 6], [1, 2, 3]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', timeout: 15000 });
  await kid.click('#listener-roll');
  await host.locator('#stage .result-scene').waitFor({ state: 'visible', timeout: 15000 });
  await host.locator('#stage .result-scene .win-badge').waitFor({ state: 'visible', ...T }); // WIN が付くまで待つ
  const scene = await host.locator('#stage .result-scene').innerText();
  for (const t of ['おやま の勝ち', '6の目', 'ヒフミ', '2倍', 'うさ → おやま に 20点', 'WIN']) assert.ok(scene.includes(t), scene);
  assert.equal(await host.locator('#stage .result-scene .fighter-card.win').count(), 1);
  assert.equal(await host.locator('#stage .result-scene .fighter-card.lose').count(), 1);
  assert.ok((await host.locator('#stage .result-scene .fighter-card.win .mdice').count()) >= 3, '勝った側の出目');
  await kid.locator('#stage .result-scene').waitFor({ state: 'visible', ...T });
  await host.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 15000 });
  const center = await host.locator('#screen-host .arena .center').innerText();
  assert.ok(center.includes('おやま の勝ち') && center.includes('ヒフミ') && center.includes('20点'), center);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- 演出中は相手が触れない(親機の演出が終わるまで待つ) ----------
/** 非同期の条件が真になるまで待つ(helpers の waitFor は同期関数用)。 */
async function pollUntil(fn, ms = 5000) {
  const t0 = Date.now();
  while (!(await fn())) { if (Date.now() - t0 > ms) throw new Error('pollUntil: timeout'); await new Promise((r) => setTimeout(r, 100)); }
}
async function hostAndQuickKid(name = 'うさ') {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const { page: kid } = await openListener(context, code, '&quick=1&watchms=400');
  await kid.locator('#screen-join').waitFor({ state: 'visible', ...T });
  await kid.locator('#join-name').fill(name);
  await kid.click('#join-challenge');
  await kid.locator('#screen-listener').waitFor({ state: 'visible', ...T });
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  return { host, kid, context, errors, code };
}

test('演出中は相手が触れない: 親機の演出が終わるまでリスナーの「振る」は出ず、終わると state.watched が進んで出る', async () => {
  const { host, kid, context, errors, code } = await hostAndQuickKid();
  await fixDice(host, diceSeq([4, 4, 6], [2, 2, 5]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', timeout: 10000 });
  await host.click('#host-roll');
  await host.locator('#stage-overlay:not([hidden])').waitFor({ state: 'attached', ...T });
  await kid.waitForTimeout(600); // リスナー側(quick)の演出は一瞬で終わっている
  assert.equal(await kid.locator('#listener-roll').evaluate((e) => e.hidden), true, '親機の演出中は振れない');
  assert.ok((await kid.locator('#my-status').innerText()).includes('演出'), await kid.locator('#my-status').innerText());
  await host.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 20000 });
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.equal(room.state.watched, room.state.seq, '親機が見終わった seq');
  assert.deepEqual(errors, []);
  await context.close();
});

test('演出中に届いた「振る」要求は、親機の演出が終わってから処理される', async () => {
  const { host, kid, context, code } = await hostAndQuickKid();
  await fixDice(host, diceSeq([4, 4, 6], [2, 2, 5]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', timeout: 10000 });
  await host.click('#host-roll');
  await host.locator('#stage-overlay:not([hidden])').waitFor({ state: 'attached', ...T });
  await kid.waitForTimeout(400);
  // 古い端末のように、画面の制限を無視して要求を送る
  await kid.evaluate(() => { document.getElementById('listener-roll').hidden = false; });
  await kid.click('#listener-roll');
  await kid.waitForTimeout(500);
  assert.equal((await readRoom(host, code)).state.lastThrow.by, 'parent', '親機の演出中は処理しない');
  await host.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 20000 });
  await pollUntil(async () => (await readRoom(host, code)).state.lastThrow.by === 'child', 5000);
  await context.close();
});

test('親機の演出が終わらない(親機が落ちた)ときは、しばらく待ってから振れるようになる(watchms)', async () => {
  const { host, kid, context, code } = await hostAndQuickKid();
  await fixDice(host, diceSeq([4, 4, 6]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', timeout: 10000 });
  await host.click('#host-roll');
  await pollUntil(async () => (await readRoom(kid, code)).state.phase === 'child', 5000);
  await host.close(); // 親機が見終わる前に落ちた(watched は書かれない)
  await kid.locator('#listener-roll').waitFor({ state: 'visible', timeout: 4000 });
  await context.close();
});

test('「動きを減らす」設定の端末でも、サイコロの演出とリーチは出る(スマホで演出が出ない対策)', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(`${url}/index.html?demo=1&dice=1,1,1&seed=7&reach=3`);
  await page.locator('#stage .cutin').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.locator('#stage .cube.hold').count(), 1);
  await context.close();
});

// ---------- 投げ込みの勢い(着地音と見た目を合わせる) ----------
test('デモ: 投げ込まれたサイコロは、器に当たる瞬間まで勢いがある(減速して先に着いて見えない)', async () => {
  const { page, context, errors } = await newPage(null, 'index.html?demo=1&dice=2,3,5&seed=7&reach=0');
  await page.locator('#stage .die-wrap').nth(2).waitFor({ state: 'attached', ...T });
  // サイコロの動きが始まるのを待ち、止めてから、時刻を指定して位置を読む
  await page.waitForFunction(() => [...document.querySelectorAll('#stage .die-wrap')].every((el) => el.getAnimations().length > 0), null, T);
  const left = await page.evaluate(() => [...document.querySelectorAll('#stage .die-wrap')].map((el) => {
    const anim = el.getAnimations()[0];
    anim.pause();
    const timing = anim.effect.getComputedTiming();
    const firstHit = timing.delay + timing.duration * 0.26; // 最初に器に当たる時刻(着地音が鳴る時刻)
    const at = (ms) => { anim.currentTime = ms; const r = el.getBoundingClientRect(); return [r.left, r.top]; };
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const start = at(timing.delay);
    const hit = at(firstHit);
    return { total: dist(start, hit), before100: dist(at(firstHit - 100), hit), before50: dist(at(firstHit - 50), hit) };
  }));
  assert.equal(left.length, 3);
  for (const d of left) {
    assert.ok(d.total > 100, `飛ぶ距離 ${d.total}`);
    // 当たる 0.1 秒前には、まだ 2 割以上の距離が残っている(減速していると 1 割を切る)
    assert.ok(d.before100 / d.total >= 0.2, `0.1秒前の残り ${(d.before100 / d.total * 100).toFixed(1)}%`);
    assert.ok(d.before50 / d.total >= 0.1, `0.05秒前の残り ${(d.before50 / d.total * 100).toFixed(1)}%`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- 振っている間の音(実際に信号が出ているかを測る) ----------
/**
 * 出口へつながる音を、測定用の analyser にも分ける。15ms ごとに { peak, rms, shaking } を window.__audio に積む。
 * shaking は、そのとき手の中でサイコロを振る絵(.hand.rattle)が出ているか。hand は、そのとき出ている役(まだなら空)。
 */
const AUDIO_TAP = () => {
  window.__audio = [];
  const original = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function connect(target, ...rest) {
    if (target instanceof AudioDestinationNode) {
      const c = target.context;
      if (!c.__tap) {
        c.__tap = c.createAnalyser();
        c.__tap.fftSize = 1024;
        const buf = new Float32Array(1024);
        setInterval(() => {
          c.__tap.getFloatTimeDomainData(buf);
          let peak = 0; let sum = 0;
          for (const v of buf) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
          window.__audio.push({ t: performance.now(), peak, rms: Math.sqrt(sum / buf.length), shaking: !!document.querySelector('#stage .hand.rattle'), hand: (document.querySelector('#stage .result-stamp') || { dataset: {} }).dataset.hand || '' });
        }, 15);
      }
      original.call(this, c.__tap);
    }
    return original.call(this, target, ...rest);
  };
};
const loudest = (samples) => ({ peak: Math.max(0, ...samples.map((x) => x.peak)), rms: Math.max(0, ...samples.map((x) => x.rms)) });

test('対戦: 親が振っている間(手の中でカラカラ)、音がはっきり鳴る', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(AUDIO_TAP);
  const { page: host, errors } = await newPage(context, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const { page: kid } = await openListener(context, code);
  await kid.locator('#join-name').fill('うさ');
  await kid.click('#join-challenge');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await host.bringToFront();
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', timeout: 20000 });
  await fixDice(host, diceSeq([2, 4, 6])); // 毎回同じ投げにする
  await host.waitForTimeout(500);
  await host.evaluate(() => { window.__audio.length = 0; });
  await host.click('#host-roll');
  await host.locator('#stage .hand.rattle').waitFor({ state: 'attached', ...T });
  await host.locator('#stage .hand.rattle').waitFor({ state: 'detached', ...T });
  await host.waitForTimeout(1800);
  const samples = await host.evaluate(() => window.__audio);
  const shaking = loudest(samples.filter((x) => x.shaking));
  const bouncing = loudest(samples.filter((x) => !x.shaking));
  // 振っている間の音が、器に当たる音に埋もれない大きさで出ている(直す前は実効値 0.03・最大振幅 0.15 ほどで、当たる音よりずっと小さかった)
  assert.ok(shaking.rms >= 0.09, `振っている間の実効値 ${shaking.rms.toFixed(3)}`);
  assert.ok(shaking.peak >= 0.35, `振っている間の最大振幅 ${shaking.peak.toFixed(3)}`);
  assert.ok(shaking.rms >= bouncing.rms / 4, `当たる音(${bouncing.rms.toFixed(3)})の 1/4 以上: ${shaking.rms.toFixed(3)}`);
  // 振る音で音が割れない(出口で 1.0 を超えない)
  assert.ok(shaking.peak <= 1.0, `振っている間の最大振幅 ${shaking.peak.toFixed(3)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('振るのを待っている間(showWaiting)は、演出が始まるまでカラカラ鳴り続け、始まると止まる', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(AUDIO_TAP);
  const { page, errors } = await newPage(context, 'index.html?demo=1&dice=2,2,5&seed=9&skip=1');
  await page.locator('#stage .result-stamp[data-hand="me"]').waitFor({ state: 'visible', ...T });
  await page.mouse.click(200, 700); // 音を出せるように、画面を一度さわる
  await page.waitForTimeout(2600);  // デモの演出が終わるのを待つ
  await page.evaluate(() => { window.ChinchiroDemo.stage.showWaiting({ name: 'うさ', char: 'kappa', color: '#3b8cff' }); });
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.__audio.length = 0; });
  // 親機の返事が遅いとき(ここでは 2 秒)も、手が振れている間は鳴り続ける
  await page.waitForTimeout(2000);
  const waiting = await page.evaluate(() => window.__audio);
  const byHalf = [0, 1, 2, 3].map((i) => loudest(waiting.filter((x) => x.t >= waiting[0].t + i * 500 && x.t < waiting[0].t + (i + 1) * 500)));
  for (const [i, part] of byHalf.entries()) assert.ok(part.rms >= 0.08, `待っている ${i * 0.5}〜${(i + 1) * 0.5} 秒の実効値 ${part.rms.toFixed(3)}`);
  assert.ok(waiting.every((x) => x.shaking), '待っている間は手が振れている');
  // 場面を片づけると、音も止まる
  await page.evaluate(() => { window.ChinchiroDemo.stage.reset(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__audio.length = 0; });
  await page.waitForTimeout(900);
  const after = loudest(await page.evaluate(() => window.__audio));
  assert.ok(after.peak < 0.01, `片づけたあとの最大振幅 ${after.peak.toFixed(3)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

/** ションベンになる 1 投(fixDice 用。diceSeq の 1 投ぶんと同じ並び)。 */
const shonbenThrow = (d) => [0.01, ...d.map((x) => (x - 0.5) / 6), 0.5];
/**
 * 演出を省かない実際の対戦で、勝負を決める投げが最後まで流れるかを、親機と子のスマホの両方で確かめる。
 * seqText の出目で親が 1 投し、子が kidRolls 回振る(0 なら親の 1 投が勝負を決める)。最後の 1 投を測る。
 */
async function decidingThrowPlaysInFull(seqText, kidRolls) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(AUDIO_TAP);
  const { page: host, errors } = await newPage(context, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  const { page: kid, errors: kidErrors } = await openListener(context, code);
  await kid.locator('#join-name').fill('うさ');
  await kid.click('#join-challenge');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await host.bringToFront();
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', timeout: 20000 });
  await fixDice(host, seqText);
  await host.waitForTimeout(300);
  const clear = async () => { for (const p of [host, kid]) await p.evaluate(() => { window.__audio.length = 0; }); };
  await clear();
  await host.click('#host-roll');
  await kid.bringToFront();
  for (let n = 0; n < kidRolls; n++) {
    await kid.locator('#listener-roll').waitFor({ state: 'visible', timeout: 25000 });
    await kid.waitForTimeout(300);
    await clear();
    await kid.click('#listener-roll');
  }
  // 投げの演出が終わると、結果シーンが出る
  await host.locator('#stage .result-scene').waitFor({ state: 'visible', timeout: 25000 });
  await kid.locator('#stage .result-scene').waitFor({ state: 'visible', timeout: 25000 });
  for (const [name, p] of [['親機', host], ['子のスマホ', kid]]) {
    const samples = await p.evaluate(() => window.__audio);
    const shaking = samples.filter((x) => x.shaking);
    const span = shaking.length ? shaking[shaking.length - 1].t - shaking[0].t : 0;
    assert.ok(span >= 400, `${name}: 手の中で振る絵が出ていた時間 ${Math.round(span)}ms`);
    assert.ok(loudest(shaking).rms >= 0.09, `${name}: 振っている間の実効値 ${loudest(shaking).rms.toFixed(3)}`);
    // 振りはじめてから役が出るまで、投げ込み〜跳ねる〜止まるの時間がある(飛ばされると 0.2 秒ほどで役が出る)
    const shown = samples.find((x) => x.t > shaking[shaking.length - 1].t && x.hand);
    assert.ok(shown, `${name}: 役が出た`);
    assert.ok(shown.t - shaking[0].t >= 1500, `${name}: 振りはじめてから役が出るまで ${Math.round(shown.t - shaking[0].t)}ms`);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(kidErrors, []);
  await context.close();
}

test('対戦: 勝負が決まる投げ(子の1投目で決着)でも、振る演出と音が飛ばされない', async () => {
  await decidingThrowPlaysInFull(diceSeq([4, 4, 6], [1, 2, 3]), 1); // 親 6の目 → 子 ヒフミ
});

test('対戦: 相手の2回目の投げ(目なしのあと、2投目で決着)でも、演出と音が飛ばされない', async () => {
  await decidingThrowPlaysInFull(diceSeq([4, 4, 6], [2, 4, 6], [2, 2, 5]), 2); // 親 6の目 → 子 目なし → 子 5の目
});

test('対戦: 子がションベンのときも、演出と音が飛ばされない', async () => {
  await decidingThrowPlaysInFull(JSON.stringify([...JSON.parse(diceSeq([4, 4, 6])), ...shonbenThrow([2, 4, 6])]), 1);
});

test('対戦: 親がションベンのときも、演出と音が飛ばされない', async () => {
  await decidingThrowPlaysInFull(JSON.stringify(shonbenThrow([2, 4, 6])), 0);
});

// ---------- 点数リセット ----------
test('点数リセット: 親機のボタンで全員の点数が持ち点に戻り、勝敗も 0 に。対戦中は押せない', async () => {
  const { host, kids, context, code, errors } = await setupMatch([['うさ', 'kappa']], { start: '300' });
  const kid = kids[0].page;
  await fixDice(host, diceSeq([4, 4, 6], [1, 2, 3]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#reset-scores').evaluate((e) => e.hidden), true, '対戦中は出ない');
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('#host-record').innerText()).includes('320点'));
  await host.locator('#reset-scores').waitFor({ state: 'visible', ...T });
  host.once('dialog', (d) => d.accept());
  await host.click('#reset-scores');
  await host.locator('#host-record').filter({ hasText: '300点' }).waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('#host-record').innerText()).includes('0勝0敗'));
  await kid.locator('#my-record').filter({ hasText: '300点' }).waitFor({ state: 'visible', ...T });
  assert.ok((await kid.locator('#my-record').innerText()).includes('0勝0敗'));
  const room = await readRoom(host, code);
  assert.equal(room.state.phase, 'lobby');
  assert.equal(Object.values(room.players)[0].points, 300);
  assert.ok((await host.locator('#screen-host [data-ref="log"]').innerText()).includes('#1'), '記録は残る');
  assert.deepEqual(errors, []);
  await context.close();
});

test('点数リセット: 確認でキャンセルすると何も変わらない', async () => {
  const { host, kids, context, code } = await setupMatch();
  const kid = kids[0].page;
  await fixDice(host, diceSeq([4, 4, 6], [1, 2, 3]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await host.locator('#reset-scores').waitFor({ state: 'visible', ...T });
  host.once('dialog', (d) => d.dismiss());
  await host.click('#reset-scores');
  await host.waitForTimeout(300);
  assert.ok((await host.locator('#host-record').innerText()).includes('120点'));
  assert.equal((await readRoom(host, code)).state.phase, 'result');
  await context.close();
});

// ---------- 消音(前回の消音を忘れて「最初から鳴らない」にならない) ----------
test('消音: 前に消音にしたまま閉じても、開き直せば音が出る', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(AUDIO_TAP);
  await context.addInitScript(() => { try { localStorage.setItem('chinchiro.muted', 'true'); } catch { /* 保存できない環境 */ } }); // 前回、消音にしたまま閉じた
  const { page: host, errors } = await newPage(context, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host);
  assert.equal((await host.locator('#mute').innerText()).trim(), '🔊', '開いたときは音が出る状態');
  const { page: kid } = await openListener(context, code);
  await kid.locator('#join-name').fill('うさ');
  await kid.click('#join-challenge');
  await host.locator('#queue .queue-row').first().waitFor({ state: 'visible', ...T });
  await host.bringToFront();
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', timeout: 20000 });
  await fixDice(host, diceSeq([2, 4, 6]));
  await host.waitForTimeout(300);
  await host.evaluate(() => { window.__audio.length = 0; });
  await host.click('#host-roll');
  await host.locator('#stage .hand.rattle').waitFor({ state: 'attached', ...T });
  await host.locator('#stage .hand.rattle').waitFor({ state: 'detached', ...T });
  const shaking = loudest((await host.evaluate(() => window.__audio)).filter((x) => x.shaking));
  assert.ok(shaking.rms >= 0.09, `振っている間の実効値 ${shaking.rms.toFixed(3)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('消音: ボタンを押すと「消音中」とはっきり出て、もう一度押すと確認の音が鳴って元に戻る', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(AUDIO_TAP);
  const { page: host, errors } = await newPage(context, 'index.html?mock=1', { width: 1280, height: 720 });
  await createRoom(host);
  const mute = host.locator('#mute');
  assert.equal((await mute.innerText()).trim(), '🔊');
  assert.equal(await mute.getAttribute('aria-pressed'), 'false');
  await mute.click();
  assert.ok((await mute.innerText()).includes('消音中'), `消音中の表示: ${await mute.innerText()}`);
  assert.equal(await mute.getAttribute('aria-pressed'), 'true');
  assert.ok(await mute.evaluate((el) => el.classList.contains('muted')), '消音中は目立つ見た目');
  await host.evaluate(() => { window.__audio.length = 0; });
  await mute.click();
  assert.equal((await mute.innerText()).trim(), '🔊');
  assert.equal(await mute.getAttribute('aria-pressed'), 'false');
  await host.waitForTimeout(600);
  const heard = loudest(await host.evaluate(() => window.__audio));
  assert.ok(heard.peak >= 0.05, `戻したときの確認の音(最大振幅 ${heard.peak.toFixed(3)})`);
  // 消音は覚えない(開き直したら音が出る)
  await mute.click();
  await host.reload();
  await host.locator('#screen-host').waitFor({ state: 'visible', ...T });
  assert.equal((await host.locator('#mute').innerText()).trim(), '🔊', '開き直したら音が出る状態');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- 戦歴(相手ごとの勝ち負け) ----------
test('戦歴: 誰と何勝何敗かが、対戦中の場と相手ごとの一覧に出る(配信者から見た勝ち負け)', async () => {
  const { host, context, errors, code, kids } = await setupMatch([['うさ', 'kappa'], ['まつ', null]]);
  const usa = kids[0].page; const matsu = kids[1].page;
  const arena = host.locator('#screen-host [data-ref="arena"] .h2h');
  const row = (name) => host.locator('#versus .rank-row2').filter({ hasText: name });
  assert.ok((await host.locator('#versus').innerText()).includes('まだ対戦がありません'));
  // 1戦目: うさ と。はじめての対戦 → 配信者の勝ち
  await fixDice(host, FIX_PARENT_4ZORO_CHILD_6ME);
  await host.click('#start-match');
  await arena.filter({ hasText: 'はじめての対戦' }).waitFor({ state: 'visible', ...T });
  await usa.locator('#screen-listener [data-ref="arena"] .h2h').filter({ hasText: 'はじめての対戦' }).waitFor({ state: 'visible', ...T });
  await playUntilResult(host, usa, code);
  await row('うさ').filter({ hasText: '1勝0敗' }).waitFor({ state: 'visible', ...T });
  await arena.filter({ hasText: '配信者 の 1勝0敗' }).waitFor({ state: 'visible', ...T });
  // 2戦目: 同じ人ともう一回 → 今度は配信者の負け
  await host.locator('#rematch').waitFor({ state: 'visible', ...T });
  await fixDice(host, FIX_PARENT_2ME_CHILD_4ZORO);
  await host.click('#rematch');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await arena.filter({ hasText: '配信者 の 1勝0敗' }).waitFor({ state: 'visible', ...T }); // 対戦中は、これまでの成績
  await playUntilResult(host, usa, code);
  await row('うさ').filter({ hasText: '1勝1敗' }).waitFor({ state: 'visible', ...T });
  await usa.locator('#screen-listener [data-ref="arena"] .h2h').filter({ hasText: '配信者 の 1勝1敗' }).waitFor({ state: 'visible', ...T });
  // 3戦目: 次の挑戦者 まつ と。相手が変わると成績も変わる
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  await host.click('#next-match');
  await fixDice(host, FIX_PARENT_4ZORO_CHILD_6ME);
  await host.locator('#start-match').waitFor({ state: 'visible', ...T });
  await host.click('#start-match');
  await arena.filter({ hasText: 'はじめての対戦' }).waitFor({ state: 'visible', ...T });
  await playUntilResult(host, matsu, code);
  await row('まつ').filter({ hasText: '1勝0敗' }).waitFor({ state: 'visible', ...T });
  // 一覧は対戦の多い順(うさ 2戦 → まつ 1戦)
  const names = await host.locator('#versus .rank-row2 .qname').allInnerTexts();
  assert.deepEqual(names.map((n) => n.trim()), ['うさ', 'まつ']);
  assert.ok((await row('うさ').innerText()).includes('1勝1敗'));
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------- 複数人対戦(親1人 対 子2〜4人が同じ卓で同時に勝負) ----------
const uidOf = (page) => page.evaluate(() => sessionStorage.getItem('chinchiro.uid'));

test('複数人: 2人と同時に対決。親が振ったあと子が順番に振り、1人ずつ勝負が決まって点数が動く', async () => {
  const { host, context, errors, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']], { name: 'おやま', table: '2' });
  const [a, b] = kids.map((k) => k.page);
  const [ua, ub] = [await uidOf(a), await uidOf(b)];
  await a.locator('#my-status').filter({ hasText: '次の対決に入ります' }).waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('#start-match').innerText()).includes('2人'), '何人と始まるかがボタンに出る');
  await fixDice(host, diceSeq([5, 5, 2], [4, 4, 4], [1, 2, 3])); // 親 2の目 → うさ 4ゾロ(勝ち ×3) → たろ ヒフミ(負け ×2)
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  let room = await readRoom(host, code);
  assert.deepEqual(room.state.match.uids, [ua, ub], '並んだ順に卓に着く');
  assert.equal(room.queue, undefined, '卓に着いた人は列から外れる');
  assert.equal(await host.locator('#screen-host .arena.multi .kid').count(), 2);
  await b.locator('#my-status').filter({ hasText: '親が振っています' }).waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  // うさの番: うさだけに「振る」が出る
  await a.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await b.locator('#my-status').filter({ hasText: 'うさ さんの番' }).waitFor({ state: 'visible', ...T });
  assert.equal(await b.locator('#listener-roll').isVisible(), false, '番でない人には「振る」が出ない');
  assert.equal(await host.locator('#screen-host .arena .kid.turn .kname').innerText(), 'うさ');
  await a.click('#listener-roll');
  // うさの勝負が決まる(対戦は続く)。点数はその場で動く
  await b.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.equal(room.state.phase, 'child');
  assert.equal(room.state.lastThrow.uid, ua);
  assert.equal(room.players[ua].points, 130);
  assert.equal(room.state.host.points, 70);
  await a.locator('#my-status').filter({ hasText: 'あなたの勝ち' }).waitFor({ state: 'visible', ...T });
  assert.equal(await a.locator('#listener-roll').isVisible(), false, '振り終わった人には「振る」が出ない');
  await host.locator('#screen-host .arena .kid.win').waitFor({ state: 'visible', ...T });
  assert.ok((await host.locator('#screen-host .arena .kid.win').innerText()).includes('+30点'));
  await b.click('#listener-roll');
  // 全員終わって結果
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.equal(room.state.phase, 'result');
  assert.equal(room.state.result.multi, true);
  assert.deepEqual(room.state.result.rows.map((r) => [r.childUid, r.winner, r.mult]), [[ua, 'child', 3], [ub, 'parent', 2]]);
  assert.deepEqual([room.players[ua].points, room.players[ua].wins, room.players[ub].points, room.players[ub].losses], [130, 1, 80, 1]);
  assert.deepEqual(room.state.host, { points: 90, wins: 1, losses: 1, drinks: 0 });
  assert.equal(room.state.log.length, 2, '記録は1人につき1件');
  const center = await host.locator('#screen-host .arena .center').innerText();
  assert.ok(center.includes('おやま 1勝1敗') && center.includes('2の目') && center.includes('合計 -10点'), center);
  assert.equal(await host.locator('#screen-host .arena .kid.lose').count(), 1);
  await b.locator('#my-status').filter({ hasText: 'あなたの負け' }).waitFor({ state: 'visible', ...T });
  await a.locator('#my-status').filter({ hasText: 'あなたの勝ち' }).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#screen-host [data-ref="log"] .log-row').count(), 2);
  assert.equal(await host.locator('#versus .rank-row2.now').count(), 2, '戦歴は対戦中の2人とも色が付く');
  // 同じメンバーでもう一回
  assert.equal(await host.locator('#rematch').innerText(), '同じメンバーでもう一回');
  await host.click('#rematch');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  assert.deepEqual((await readRoom(host, code)).state.match.uids, [ua, ub]);
  assert.deepEqual(errors.concat(kids[0].errors, kids[1].errors), []);
  await context.close();
});

test('複数人: 親がヒフミなら、3人とも振らずに勝ち', async () => {
  const { host, context, errors, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni'], ['はな', 'kaguya']], { table: '3' });
  await fixDice(host, diceSeq([1, 2, 3]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.equal(room.state.phase, 'result');
  assert.deepEqual(room.state.result.rows.map((r) => [r.winner, r.mult]), [['child', 2], ['child', 2], ['child', 2]]);
  assert.deepEqual(Object.values(room.players).map((p) => p.points), [120, 120, 120]);
  assert.equal(room.state.host.points, 40);
  assert.equal(await host.locator('#screen-host .arena .kid.win').count(), 3);
  const center = await host.locator('#screen-host .arena .center').innerText();
  assert.ok(center.includes('全員の勝ち') && center.includes('ヒフミ') && center.includes('合計 -60点'), center);
  for (const k of kids) await k.page.locator('#my-status').filter({ hasText: 'あなたの勝ち' }).waitFor({ state: 'visible', ...T });
  assert.deepEqual(errors.concat(...kids.map((k) => k.errors)), []);
  await context.close();
});

test('複数人: 同じ役は引き分けで点が動かず、振り直さない。飲みは負けた人だけ', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']], { table: '4', mode: 'both' });
  const [a, b] = kids.map((k) => k.page);
  await fixDice(host, diceSeq([4, 4, 6], [6, 2, 2], [3, 3, 1])); // 親 6の目 → うさ 6の目(引き分け) → たろ 1の目(負け)
  assert.ok((await host.locator('#start-match').innerText()).includes('2人'), '4人まで入れる卓でも、並んでいる2人で始まる');
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await a.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await a.click('#listener-roll');
  await b.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  let room = await readRoom(host, code);
  assert.equal(room.state.match.round, 1, '振り直さない');
  assert.equal(room.state.phase, 'child');
  await a.locator('#my-status').filter({ hasText: '引き分け' }).waitFor({ state: 'visible', ...T });
  assert.ok(!(await a.locator('#my-status').innerText()).includes('もう一度'));
  await b.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.deepEqual(room.state.result.rows.map((r) => [r.winner, r.mult]), [['draw', 0], ['parent', 1]]);
  assert.deepEqual(Object.values(room.players).map((p) => [p.points, p.wins, p.losses, p.drinks]), [[100, 0, 0, 0], [90, 0, 1, 1]]);
  assert.deepEqual(room.state.host, { points: 110, wins: 1, losses: 0, drinks: 0 });
  assert.ok((await host.locator('#screen-host .arena .kid.draw').innerText()).includes('引き分け'));
  assert.ok((await host.locator('#screen-host .arena .kid.lose').innerText()).includes('1口 × 1 飲む'));
  assert.ok((await host.locator('#screen-host [data-ref="log"]').innerText()).includes('引き分け'));
  await b.locator('#my-status').filter({ hasText: '1口 × 1 飲む' }).waitFor({ state: 'visible', ...T });
  await context.close();
});

test('複数人: 並んでいるのが1人なら今までどおり1対1(引き分けはもう一度)。人数は親機でいつでも変えられる', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa']], { table: '4' });
  const kid = kids[0].page;
  assert.equal((await readRoom(host, code)).settings.table, 4);
  assert.equal(await host.locator('#start-match').innerText(), '対決スタート');
  assert.ok((await kid.locator('#screen-listener [data-ref="table-note"]').innerText()).includes('4人まで'));
  await host.evaluate(() => { Math.random = () => 0.5; }); // 出目は毎回 4ゾロ → 引き分け
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#screen-host .arena.multi').count(), 0, '1人なら1対1の並び');
  assert.equal(await host.locator('#screen-host .arena .fighter.child .fname').innerText(), 'うさ');
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await host.locator('.arena .center .status').filter({ hasText: 'もう一度' }).waitFor({ state: 'visible', ...T });
  assert.equal((await readRoom(host, code)).state.match.round, 2);
  // 一度に対決する人数を 2 人に変える(対戦中でも変えられ、次の「対決スタート」から効く)
  await host.click('#table-pick [data-table="2"]');
  await host.locator('#table-pick [data-table="2"][aria-pressed="true"]').waitFor({ state: 'visible', ...T });
  assert.equal((await readRoom(host, code)).settings.table, 2);
  await kid.locator('#screen-listener [data-ref="table-note"]').filter({ hasText: '2人まで' }).waitFor({ state: 'visible', ...T });
  await host.click('#table-pick [data-table="1"]');
  await kid.locator('#screen-listener [data-ref="table-note"]').filter({ hasText: '1人ずつ' }).waitFor({ state: 'visible', ...T });
  await context.close();
});

test('複数人: 設定の無い前からの部屋は4人まで同時に対決でき、5人目は列に残る', async () => {
  const { host, context, code } = await setupMatch([['い', 'kappa'], ['ろ', 'akaoni'], ['は', 'kaguya'], ['に', 'inu'], ['ほ', 'saru']], { table: '1' });
  await host.evaluate((c) => { // 前の版で作った部屋をまねる(settings.table が無い)
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    delete db.rooms[c].settings.table;
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
  }, code);
  await host.reload();
  await host.locator('#start-match').filter({ hasText: '4人' }).waitFor({ state: 'visible', ...T });
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.equal(room.state.match.uids.length, 4);
  assert.equal(Object.keys(room.queue).length, 1, '5人目は順番待ちに残る');
  assert.equal(await host.locator('#screen-host .arena.multi .kid').count(), 4);
  assert.equal(await host.locator('#queue .queue-row').count(), 1);
  await context.close();
});

test('複数人: 代わりに振るは今の番の人の投げになり、番でない人の要求は捨てる。途中で開き直しても続きから', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']], { table: '2' }, '&proxy=300');
  const [a, b] = kids.map((k) => k.page);
  const [ua, ub] = [await uidOf(a), await uidOf(b)];
  await fixDice(host, diceSeq([5, 5, 2], [1, 3, 6], [4, 4, 4], [3, 3, 1]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#roll-for-child').waitFor({ state: 'visible', ...T });
  await host.click('#roll-for-child'); // うさの1投目(役なし)
  await pollUntil(async () => (await readRoom(host, code)).state.match.kids[ua].throws?.length === 1);
  let room = await readRoom(host, code);
  assert.equal(room.state.lastThrow.uid, ua);
  assert.equal(room.state.match.turn, 0, '役が出るまでは同じ人の番');
  // 番でない たろ が「振る」要求を直接書いても、何も起きない
  const before = room.state.seq;
  await b.evaluate((c) => {
    const uid = sessionStorage.getItem('chinchiro.uid');
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].actions = { [uid]: { type: 'roll', at: Date.now() } };
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, code);
  await host.waitForTimeout(600);
  room = await readRoom(host, code);
  assert.equal(room.state.seq, before, 'state は変わらない');
  assert.equal(room.actions, undefined, '要求は消される');
  // 親機を開き直しても、同じ人の番から続けられる
  await host.reload();
  await host.locator('#screen-host .arena.multi .kid.turn').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#screen-host .arena .kid.turn .kname').innerText(), 'うさ');
  await a.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await a.reload(); // スマホも開き直す
  await a.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([4, 4, 4], [3, 3, 1]));
  await a.click('#listener-roll');
  await b.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await b.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.deepEqual(room.state.result.rows.map((r) => [r.childUid, r.winner, r.mult]), [[ua, 'child', 3], [ub, 'parent', 1]]);
  await context.close();
});

test('複数人: 登場シーンに全員が並び、1人決まるたびに短い結果、最後に全員のまとめが出る(全端末)', async () => {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host, { name: 'おやま', table: '2' });
  const { page: a } = await joinAs(context, code, 'うさ', 'kappa');
  const { page: b } = await joinAs(context, code, 'たろ', 'akaoni');
  await host.locator('#queue .queue-row').nth(1).waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([5, 5, 2], [4, 4, 4], [1, 2, 3]));
  await host.click('#start-match');
  // 登場: 親と、子2人の小さいカード
  await host.locator('#stage-overlay:not([hidden]) .intro.multi').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#stage .intro .fighter-card.mini').count(), 2);
  const intro = await host.locator('#stage .intro').innerText();
  for (const t of ['おやま', 'うさ', 'たろ', 'VS']) assert.ok(intro.includes(t), intro);
  await b.locator('#stage-overlay:not([hidden]) .intro.multi').waitFor({ state: 'visible', ...T });
  await host.locator('#host-roll').waitFor({ state: 'visible', timeout: 10000 });
  await host.click('#host-roll');
  await a.locator('#listener-roll').waitFor({ state: 'visible', timeout: 20000 });
  await a.click('#listener-roll');
  // うさの勝負が決まった: 親 対 うさ の短い結果シーン(まとめではない)
  await host.locator('#stage .result-scene .win-badge').waitFor({ state: 'visible', timeout: 25000 });
  assert.equal(await host.locator('#stage .result-scene.multi').count(), 0);
  const one = await host.locator('#stage .result-scene').innerText();
  for (const t of ['うさ の勝ち', '4ゾロ', 'おやま → うさ に 30点']) assert.ok(one.includes(t), one);
  await b.locator('#listener-roll').waitFor({ state: 'visible', timeout: 20000 });
  assert.equal(await phaseOf(host, code), 'child', '1人決まっても対戦は続く');
  await b.click('#listener-roll');
  // 全員終わった: まとめ(子が1人1行)
  await host.locator('#stage .result-scene.multi .kid-result.show').nth(1).waitFor({ state: 'visible', timeout: 30000 });
  await host.locator('#stage .result-scene.multi.show-pay').waitFor({ state: 'visible', ...T });
  const sum = await host.locator('#stage .result-scene.multi').innerText();
  for (const t of ['おやま 1勝1敗', 'うさ', 'たろ', '4ゾロ', 'ヒフミ', '勝ち', '負け', '+30点', '-20点', '合計 -10点']) assert.ok(sum.includes(t), sum);
  assert.equal(await host.locator('#stage .kid-result.win').count(), 1);
  assert.equal(await host.locator('#stage .kid-result.lose').count(), 1);
  assert.equal(await host.locator('#stage .kid-result .mdice').count(), 6, '2人ぶんの出目');
  await a.locator('#stage .result-scene.multi').waitFor({ state: 'visible', timeout: 30000 });
  await host.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 15000 });
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  assert.deepEqual(errors, []);
  await context.close();
});

test('代わりに振る: 番の人の接続が切れているときは、20秒待たずにすぐ出る', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa']]); // proxy は既定(20秒)のまま
  const kid = kids[0].page;
  await fixDice(host, FIX_PARENT_4ZORO_CHILD_6ME);
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await host.waitForTimeout(300);
  assert.equal(await host.locator('#roll-for-child').isVisible(), false, 'つながっている間は待つ');
  await kid.evaluate((c) => { // 接続が切れた印(online=false)。本番では回線が切れると同期先が自動で付ける
    const uid = sessionStorage.getItem('chinchiro.uid');
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].players[uid].online = false;
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, code);
  await host.locator('#roll-for-child').waitFor({ state: 'visible', timeout: 3000 });
  await host.click('#roll-for-child');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  assert.equal((await readRoom(host, code)).state.result.winner, 'parent');
  await context.close();
});

test('複数人: 「代わりに振る」が重なっても、次の人の投げにはならない', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']], { table: '2' }, '&proxy=300');
  const [ua, ub] = [await uidOf(kids[0].page), await uidOf(kids[1].page)];
  await fixDice(host, diceSeq([5, 5, 2], [4, 4, 4], [3, 3, 1])); // 親 2の目 → うさ 4ゾロ(ここで うさ は終わり、たろ の番)
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#roll-for-child').waitFor({ state: 'visible', ...T });
  await host.evaluate(() => { const b = document.getElementById('roll-for-child'); b.click(); b.click(); }); // うさ の番に2回押された
  await host.waitForTimeout(800);
  const room = await readRoom(host, code);
  assert.equal(room.state.lastThrow.uid, ua, '投げたのは うさ だけ');
  assert.equal(room.state.match.kids[ub].throws, undefined, 'たろ はまだ振っていない');
  assert.equal(room.state.match.turn, 1);
  assert.equal(room.state.phase, 'child');
  assert.equal(room.players[ub].points, undefined, 'たろ の点数は動いていない');
  await context.close();
});

test('複数人: 番が来る前に書かれた「振る」要求は、前の人の投げのあとに勝手に使われない', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']], { table: '2' });
  const [a, b] = kids.map((k) => k.page);
  const [ua, ub] = [await uidOf(a), await uidOf(b)];
  await fixDice(host, diceSeq([5, 5, 2], [4, 4, 4], [3, 3, 1]));
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await a.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await b.evaluate(([c, first, second]) => { // 2人ぶんの要求が同時に届いた(たろ は自分の番の前に書いた)
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].actions = { [first]: { type: 'roll', at: Date.now() }, [second]: { type: 'roll', at: Date.now() } };
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, [code, ua, ub]);
  await b.locator('#listener-roll').waitFor({ state: 'visible', ...T }); // うさ の投げが済んで、たろ の番
  await host.waitForTimeout(600);
  const room = await readRoom(host, code);
  assert.equal(room.state.match.kids[ua].throws.length, 1);
  assert.equal(room.state.match.kids[ub].throws, undefined, 'たろ の投げは、たろ が押すまで始まらない');
  assert.equal(room.state.lastThrow.uid, ua);
  assert.equal(room.actions, undefined, '残った要求は捨てる');
  await context.close();
});

// ---------- 先攻(親)を選ぶ・リスナー同士・トーナメント ----------
const settingsOf = async (page, code) => (await readRoom(page, code)).settings;
/** 出目を固定する前に、並びを混ぜる乱数を n 回ぶん「混ぜない値」にする(トーナメント表が並んだ順のままになる)。 */
const fixNoShuffle = (page, n, seqText) => page.evaluate(([k, txt]) => { const seq = Array(k).fill(0.999).concat(JSON.parse(txt)); Math.random = () => (seq.length ? seq.shift() : 0.5); }, [n, seqText]);

test('先攻を選ぶ: 挑戦者を先攻(親)にすると、挑戦者が先に振り、配信者は後から振る。もう一回のときも選び直せる', async () => {
  const { host, context, errors, code, kids } = await setupMatch([['うさ', 'kappa']], { name: 'おやま' });
  const kid = kids[0].page;
  const uid = await uidOf(kid);
  // ふだんは配信者が先攻(親)
  await host.locator('#lineup [data-first="host"][aria-pressed="true"]').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#lineup [data-first]').count(), 2);
  await host.click(`#lineup [data-first="${uid}"]`);
  await host.locator(`#lineup [data-first="${uid}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T });
  await pollUntil(async () => (await settingsOf(host, code)).first === 'guest'); // 次からも「挑戦者が先」を覚える
  await host.locator('#screen-host .arena .fighter.host .fname').filter({ hasText: 'うさ' }).waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([5, 5, 2], [4, 4, 4])); // うさ(親)2の目 → おやま(子)4ゾロ
  await host.click('#start-match');
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  let room = await readRoom(host, code);
  assert.equal(room.state.match.puid, uid);
  assert.deepEqual(room.state.match.uids, ['host']);
  assert.ok((await kid.locator('#my-status').innerText()).includes('あなたの番!(親・先に振る)'));
  assert.equal(await host.locator('#host-roll').isVisible(), false, '配信者は後攻なので、まだ振れない');
  assert.ok((await host.locator('#screen-host .arena .status').innerText()).includes('うさ さん(親)の番'));
  await kid.click('#listener-roll');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await kid.locator('#my-status').filter({ hasText: 'おやま さんが振っています' }).waitFor({ state: 'visible', ...T });
  assert.equal(await kid.locator('#listener-roll').isVisible(), false);
  await host.click('#host-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.deepEqual([room.state.result.winner, room.state.result.mult, room.state.result.childUid, room.state.result.parentUid], ['child', 3, 'host', uid]);
  assert.deepEqual(room.state.host, { points: 130, wins: 1, losses: 0, drinks: 0 });
  assert.deepEqual([room.players[uid].points, room.players[uid].wins, room.players[uid].losses], [70, 0, 1]);
  const center = await host.locator('#screen-host .arena .center').innerText();
  assert.ok(center.includes('おやま の勝ち') && center.includes('うさ → おやま に 30点'), center);
  await kid.locator('#my-status').filter({ hasText: 'あなたの負け' }).waitFor({ state: 'visible', ...T });
  const log = await host.locator('#screen-host [data-ref="log"] .log-row').first().innerText();
  assert.ok(log.includes('うさ') && log.includes('おやまの勝ち') && log.includes('30点') && !log.includes('親'), log);
  await kid.locator('#screen-listener [data-ref="log"] .log-row.mine').waitFor({ state: 'visible', ...T });
  await host.locator('#versus .rank-row2').filter({ hasText: 'うさ' }).filter({ hasText: '1勝0敗' }).waitFor({ state: 'visible', ...T }); // 戦歴は配信者から見た勝ち負け
  // もう一回: さっきと同じ人が先攻のまま。配信者に変えて始める
  await host.locator(`#lineup [data-first="${uid}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T });
  await host.click('#lineup [data-first="host"]');
  await host.locator('#lineup [data-first="host"][aria-pressed="true"]').waitFor({ state: 'visible', ...T });
  await host.click('#rematch');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.equal(room.state.match.puid, undefined, '配信者が親');
  assert.deepEqual(room.state.match.uids, [uid]);
  await kid.locator('#my-status').filter({ hasText: '親が振っています' }).waitFor({ state: 'visible', ...T });
  assert.deepEqual(errors.concat(kids[0].errors), []);
  await context.close();
});

test('リスナー同士: 配信者は振らず、リスナーの1人が親になって先に振る。点はリスナーの間で動く', async () => {
  const { host, context, errors, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']], { name: 'おやま' });
  const [a, b] = kids.map((k) => k.page);
  const [ua, ub] = [await uidOf(a), await uidOf(b)];
  await host.click('#mode-pick [data-vs="guest"]');
  await host.locator('#mode-pick [data-vs="guest"][aria-pressed="true"]').waitFor({ state: 'visible', ...T });
  assert.equal((await settingsOf(host, code)).vs, 'guest');
  // 次の対決: 先頭の2人。先に並んだ うさ が先攻(親)。たろ に変える
  await host.locator(`#lineup [data-first="${ua}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#lineup [data-first]').count(), 2);
  assert.equal(await host.locator('#lineup [data-first="host"]').count(), 0, '配信者は出ない');
  assert.equal(await host.locator('#start-match').innerText(), '対決スタート');
  await a.locator('#my-status').filter({ hasText: '次の対決に入ります' }).waitFor({ state: 'visible', ...T });
  assert.ok((await a.locator('#screen-listener [data-ref="table-note"]').innerText()).includes('リスナー同士'));
  await host.click(`#lineup [data-first="${ub}"]`);
  await host.locator(`#lineup [data-first="${ub}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([4, 4, 6], [1, 2, 3])); // たろ(親)6の目 → うさ ヒフミ
  await host.click('#start-match');
  await b.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  let room = await readRoom(host, code);
  assert.equal(room.state.match.puid, ub);
  assert.deepEqual(room.state.match.uids, [ua]);
  assert.equal(room.queue, undefined, '2人とも列から外れる');
  assert.ok((await b.locator('#my-status').innerText()).includes('あなたの番!(親・先に振る)'));
  await a.locator('#my-status').filter({ hasText: 'たろ さん(親)が振っています' }).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#host-roll').isVisible(), false, '配信者は振らない');
  assert.equal(await host.locator('#screen-host .arena .fighter.host .fname').innerText(), 'たろ');
  assert.equal(await host.locator('#screen-host .arena .fighter.child .fname').innerText(), 'うさ');
  await b.click('#listener-roll');
  await a.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await b.locator('#my-status').filter({ hasText: 'うさ さんが振っています' }).waitFor({ state: 'visible', ...T });
  await a.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.deepEqual([room.state.result.winner, room.state.result.mult, room.state.result.parentUid, room.state.result.childUid], ['parent', 2, ub, ua]);
  assert.deepEqual([room.players[ub].points, room.players[ub].wins, room.players[ua].points, room.players[ua].losses], [120, 1, 80, 1]);
  assert.deepEqual(room.state.host, { points: 100, wins: 0, losses: 0, drinks: 0 }, '配信者の成績は動かない');
  await b.locator('#my-status').filter({ hasText: 'あなたの勝ち' }).waitFor({ state: 'visible', ...T });
  await a.locator('#my-status').filter({ hasText: 'あなたの負け' }).waitFor({ state: 'visible', ...T });
  const center = await host.locator('#screen-host .arena .center').innerText();
  assert.ok(center.includes('たろ の勝ち') && center.includes('うさ → たろ に 20点') && center.includes('これまで たろ の 1勝0敗'), center);
  const versus = await host.locator('#versus').innerText();
  assert.ok(versus.includes('リスナー同士') && versus.includes('1勝0敗') && versus.includes('うさ') && versus.includes('たろ'), versus);
  await a.locator('#screen-listener [data-ref="log"] .log-row.mine').waitFor({ state: 'visible', ...T });
  await b.locator('#screen-listener [data-ref="log"] .log-row.mine').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#rematch').innerText(), '同じ人ともう一回');
  assert.deepEqual(errors.concat(kids[0].errors, kids[1].errors), []);
  await context.close();
});

test('リスナー同士: 親1人 対 2人。親が負け役なら2人とも勝ちで、親の点はまとめて動く。親の番でも「代わりに振る」が使える', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni'], ['はな', 'kaguya']], {}, '&proxy=300');
  const [ua, ub, uc] = [await uidOf(kids[0].page), await uidOf(kids[1].page), await uidOf(kids[2].page)];
  await host.click('#mode-pick [data-vs="guest"]');
  await host.locator('#table-pick [data-table="1"][aria-pressed="true"]').waitFor({ state: 'visible', ...T }); // リスナー同士は 1対1 から
  assert.ok((await host.locator('#table-pick').innerText()).includes('親の相手の人数'));
  await host.click('#table-pick [data-table="2"]');
  await host.locator('#start-match').filter({ hasText: '親1人 対 2人' }).waitFor({ state: 'visible', ...T });
  const s = await settingsOf(host, code);
  assert.deepEqual([s.gtable, s.table], [2, 1], 'リスナー同士の人数は、配信者 対 リスナーの人数とは別に覚える');
  assert.equal(await host.locator('#lineup [data-first]').count(), 3);
  await fixDice(host, diceSeq([1, 2, 3])); // うさ(親)ヒフミ
  await host.click('#start-match');
  await host.locator('#roll-for-child').waitFor({ state: 'visible', ...T }); // 親(うさ)が振らないので、代わりに振る
  let room = await readRoom(host, code);
  assert.deepEqual([room.state.match.puid, room.state.match.uids], [ua, [ub, uc]]);
  await host.click('#roll-for-child');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.deepEqual([room.state.lastThrow.by, room.state.lastThrow.uid], ['parent', ua]);
  assert.deepEqual(room.state.result.rows.map((r) => [r.parentUid, r.childUid, r.winner, r.mult]), [[ua, ub, 'child', 2], [ua, uc, 'child', 2]]);
  assert.deepEqual([room.players[ua].points, room.players[ua].losses, room.players[ub].points, room.players[uc].points], [60, 2, 120, 120]);
  assert.equal(room.state.host.points, 100);
  const center = await host.locator('#screen-host .arena .center').innerText();
  assert.ok(center.includes('子 全員の勝ち') && center.includes('うさ は') && center.includes('うさ 合計 -40点'), center);
  await kids[0].page.locator('#my-status').filter({ hasText: 'あなた(親)は 0勝2敗' }).waitFor({ state: 'visible', ...T });
  await kids[1].page.locator('#my-status').filter({ hasText: 'あなたの勝ち' }).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#rematch').innerText(), '同じメンバーでもう一回');
  await context.close();
});

test('トーナメント: 4人の勝ち抜き戦。試合ごとに先攻を選べて、勝った人が上がり、優勝が決まる', async () => {
  const { host, context, errors, code, kids } = await setupMatch([['い', 'kappa'], ['ろ', 'akaoni'], ['は', 'kaguya'], ['に', 'inu']], { name: 'おやま' });
  const u = await Promise.all(kids.map((k) => uidOf(k.page)));
  await host.click('#mode-pick [data-vs="tour"]');
  await host.locator('#tour-start').filter({ hasText: '4人' }).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#table-pick').isVisible(), false, 'トーナメントは1対1なので人数は選ばない');
  assert.equal(await host.locator('#start-match').isVisible(), false);
  await kids[0].page.locator('#my-status').filter({ hasText: 'トーナメントに出ます' }).waitFor({ state: 'visible', ...T });
  // 並んだ順のまま表を作る: 準決勝は い 対 は、ろ 対 に
  await fixNoShuffle(host, 3, diceSeq([4, 4, 6], [1, 2, 3])); // 出目は試合ごとに決め直す(結果の紙吹雪も乱数を使うため)
  await host.click('#tour-start');
  await host.locator('#screen-host [data-ref="bracket"] .bmatch.now').waitFor({ state: 'visible', ...T });
  let room = await readRoom(host, code);
  assert.deepEqual(room.state.tour.rounds[0].map((c) => [c.a, c.b]), [[u[0], u[2]], [u[1], u[3]]]);
  assert.equal(room.queue, undefined, '出る人は列から外れる');
  assert.equal(await host.locator('#mode-pick [data-vs="host"]').isDisabled(), true, 'トーナメント中は対戦の形を変えられない');
  await kids[0].page.locator('#my-status').filter({ hasText: '次はあなたの試合です' }).waitFor({ state: 'visible', ...T });
  await kids[1].page.locator('#my-status').filter({ hasText: '自分の試合を待っています' }).waitFor({ state: 'visible', ...T });
  await kids[1].page.locator('#screen-listener [data-ref="bracket"] .bp.me').first().waitFor({ state: 'visible', ...T });
  assert.equal(await kids[1].page.locator('#requeue').isVisible(), false, '勝ち残っている間は並び直さない');
  // 表示専用の画面にも表が出る
  const stagePage = await context.newPage();
  await stagePage.goto(`${url}/index.html?mock=1&room=${code}&stage=1&quick=1`);
  await stagePage.locator('#screen-stage [data-ref="bracket"] .bmatch').first().waitFor({ state: 'visible', ...T });
  assert.equal(await stagePage.locator('#screen-stage button').count(), 0);
  // 準決勝1: い(先攻)対 は → い の勝ち
  assert.equal(await host.locator('#start-match').innerText(), '試合スタート(準決勝)');
  await host.locator(`#lineup [data-first="${u[0]}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T });
  await host.click('#start-match');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#tour-end').isVisible(), false, '試合中は中止できない');
  await kids[0].page.click('#listener-roll');
  await kids[2].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kids[2].page.click('#listener-roll');
  await host.locator('#next-match').filter({ hasText: '次の試合へ' }).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#rematch').isVisible(), false, 'トーナメントの試合は、もう一回しない');
  assert.ok((await host.locator('#screen-host .arena .tnote').innerText()).includes('い が 決勝へ'));
  await kids[0].page.locator('#my-status').filter({ hasText: '決勝へ進みます' }).waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.equal(room.state.tour.rounds[0][0].w, u[0]);
  assert.equal(room.state.tour.rounds[1][0].a, u[0]);
  assert.deepEqual([room.players[u[0]].points, room.players[u[2]].points], [120, 80], '点はふだんと同じように動く');
  await host.click('#next-match');
  await kids[2].page.locator('#my-status').filter({ hasText: 'トーナメント敗退' }).waitFor({ state: 'visible', ...T });
  await kids[2].page.locator('#requeue').waitFor({ state: 'visible', ...T });
  // 準決勝2: 先攻を に に変える → に がヒフミで、ろ の勝ち
  await host.click(`#lineup [data-first="${u[3]}"]`);
  await host.locator(`#lineup [data-first="${u[3]}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([1, 2, 3]));
  await host.click('#start-match');
  await kids[3].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  assert.equal((await readRoom(host, code)).state.match.puid, u[3]);
  await kids[3].page.click('#listener-roll');
  await host.locator('#next-match').filter({ hasText: '次の試合へ' }).waitFor({ state: 'visible', ...T });
  assert.equal((await readRoom(host, code)).state.tour.rounds[0][1].w, u[1]);
  await host.click('#next-match');
  // 決勝: い 対 ろ → ろ の優勝
  await host.locator('#start-match').filter({ hasText: '試合スタート(決勝)' }).waitFor({ state: 'visible', ...T });
  await fixDice(host, diceSeq([2, 2, 5], [6, 6, 6]));
  await host.click('#start-match');
  await kids[0].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kids[0].page.click('#listener-roll');
  await kids[1].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kids[1].page.click('#listener-roll');
  await host.locator('#next-match').filter({ hasText: '表にもどる' }).waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.equal(room.state.tour.champ, u[1]);
  assert.ok((await host.locator('#screen-host .arena .tnote').innerText()).includes('ろ 優勝'));
  await kids[1].page.locator('#my-status').filter({ hasText: '優勝' }).waitFor({ state: 'visible', ...T });
  await kids[0].page.locator('#my-status').filter({ hasText: 'あなたの負け' }).waitFor({ state: 'visible', ...T });
  await host.locator('#screen-host [data-ref="bracket"] .bchamp.decided').filter({ hasText: 'ろ' }).waitFor({ state: 'visible', ...T });
  await stagePage.locator('#screen-stage [data-ref="bracket"] .bchamp.decided').filter({ hasText: 'ろ' }).waitFor({ state: 'visible', ...T });
  await host.click('#next-match');
  await host.locator('#screen-host .arena .status').filter({ hasText: 'ろ の優勝' }).waitFor({ state: 'visible', ...T });
  await kids[1].page.locator('#my-status').filter({ hasText: '優勝! おめでとう' }).waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#start-match').isVisible(), false);
  // 終える: 表が消えて、ふつうの対戦に戻れる
  assert.equal(await host.locator('#tour-end').innerText(), 'トーナメントを終える');
  await host.click('#tour-end');
  await pollUntil(async () => (await readRoom(host, code)).state.tour === undefined);
  await host.locator('#screen-host [data-ref="bracket"]').waitFor({ state: 'hidden', ...T });
  assert.equal(await host.locator('#mode-pick [data-vs="host"]').isDisabled(), false);
  await kids[1].page.locator('#requeue').waitFor({ state: 'visible', ...T });
  assert.deepEqual(errors.concat(...kids.map((k) => k.errors)), []);
  await context.close();
});

test('トーナメント: 配信者も出られる。3人なら1人は不戦勝。途中でやめられる', async () => {
  const { host, context, code, kids } = await setupMatch([['い', 'kappa'], ['ろ', 'akaoni']], { name: 'おやま' });
  const u = await Promise.all(kids.map((k) => uidOf(k.page)));
  await host.click('#mode-pick [data-vs="tour"]');
  await host.locator('#tour-start').filter({ hasText: '2人' }).waitFor({ state: 'visible', ...T });
  await host.click('#tour-setup [data-tourhost="1"]');
  await host.locator('#tour-start').filter({ hasText: '3人' }).waitFor({ state: 'visible', ...T });
  assert.equal((await settingsOf(host, code)).tourHost, true);
  await fixNoShuffle(host, 2, diceSeq([1, 2, 3]));
  await host.click('#tour-start');
  await host.locator('#screen-host [data-ref="bracket"] .bmatch.bye').waitFor({ state: 'visible', ...T });
  let room = await readRoom(host, code);
  assert.deepEqual(room.state.tour.rounds[0].map((c) => [c.a, c.b, c.w]), [['host', u[1], ''], [u[0], '', u[0]]], 'い は不戦勝');
  assert.ok((await host.locator('#screen-host [data-ref="bracket"]').innerText()).includes('不戦勝'));
  await host.locator('#lineup [data-first="host"][aria-pressed="true"]').waitFor({ state: 'visible', ...T });
  await host.click('#start-match'); // おやま(先攻)対 ろ → おやま がヒフミ
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#next-match').filter({ hasText: '次の試合へ' }).waitFor({ state: 'visible', ...T });
  room = await readRoom(host, code);
  assert.deepEqual(room.state.tour.rounds[1][0], { a: u[1], b: u[0], w: '' });
  await host.click('#next-match');
  await host.locator('#start-match').filter({ hasText: '試合スタート(決勝)' }).waitFor({ state: 'visible', ...T });
  // 途中でやめる(確認あり)
  host.once('dialog', (d) => d.dismiss());
  await host.click('#tour-end');
  await host.waitForTimeout(300);
  assert.ok((await readRoom(host, code)).state.tour, 'キャンセルすると続く');
  host.once('dialog', (d) => d.accept());
  await host.click('#tour-end');
  await pollUntil(async () => (await readRoom(host, code)).state.tour === undefined);
  room = await readRoom(host, code);
  assert.equal(room.state.phase, 'lobby');
  assert.equal(room.state.host.points, 80, 'ここまでの点数は残る');
  await host.locator('#tour-start').waitFor({ state: 'hidden', ...T }); // 並んでいる人がいないので、まだ始められない
  await context.close();
});

test('トーナメント: 決勝の登場シーンに回戦の名前が出て、優勝が決まると優勝の場面が流れる(全端末)', async () => {
  const { page: host, context, errors } = await newPage(null, 'index.html?mock=1', { width: 1280, height: 720 });
  const code = await createRoom(host, { name: 'おやま' });
  const { page: a } = await joinAs(context, code, 'うさ', 'kappa');
  const { page: b } = await joinAs(context, code, 'たろ', 'akaoni');
  await host.locator('#queue .queue-row').nth(1).waitFor({ state: 'visible', ...T });
  await host.click('#mode-pick [data-vs="tour"]');
  await host.locator('#tour-start').waitFor({ state: 'visible', ...T });
  await fixNoShuffle(host, 1, diceSeq([1, 2, 3])); // うさ(先攻)がヒフミ → たろ の優勝
  await host.click('#tour-start');
  await host.locator('#start-match').filter({ hasText: '決勝' }).waitFor({ state: 'visible', ...T });
  await host.click('#start-match');
  await host.locator('#stage-overlay:not([hidden]) .intro').waitFor({ state: 'visible', ...T });
  assert.equal(await host.locator('#stage .intro .start-text').innerText(), '決勝 スタート!');
  await a.locator('#listener-roll').waitFor({ state: 'visible', timeout: 15000 });
  await a.click('#listener-roll');
  await host.locator('#stage .champ-scene.show').waitFor({ state: 'visible', timeout: 40000 });
  const scene = await host.locator('#stage .champ-scene').innerText();
  assert.ok(scene.includes('たろ') && scene.includes('優勝') && scene.includes('2人のトーナメント'), scene);
  await b.locator('#stage .champ-scene.show').waitFor({ state: 'visible', timeout: 40000 });
  await host.locator('#stage-overlay[hidden]').waitFor({ state: 'attached', timeout: 15000 });
  await host.locator('#next-match').filter({ hasText: '表にもどる' }).waitFor({ state: 'visible', ...T });
  assert.deepEqual(errors, []);
  await context.close();
});

test('戦歴: 前の版の部屋(勝ち負けだけ残っている)でも今までの戦歴が出て、次の決着から新しい形に引き継がれる', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa']], { name: 'おやま' });
  const kid = kids[0].page;
  const uid = await uidOf(kid);
  await kid.evaluate((c) => { // 前の版で 配信者の 2勝1敗(= うさ の 1勝2敗)
    const id = sessionStorage.getItem('chinchiro.uid');
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    Object.assign(db.rooms[c].players[id], { wins: 1, losses: 2, points: 90 });
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, code);
  await host.locator('#versus .rank-row2').filter({ hasText: 'うさ' }).filter({ hasText: '2勝1敗' }).waitFor({ state: 'visible', ...T });
  await fixDice(host, FIX_PARENT_4ZORO_CHILD_6ME); // 配信者の勝ち
  await host.click('#start-match');
  await host.locator('#screen-host [data-ref="arena"] .h2h').filter({ hasText: 'おやま の 2勝1敗' }).waitFor({ state: 'visible', ...T });
  await playUntilResult(host, kid, code);
  await host.locator('#versus .rank-row2').filter({ hasText: 'うさ' }).filter({ hasText: '3勝1敗' }).waitFor({ state: 'visible', ...T });
  const room = await readRoom(host, code);
  assert.ok(room.state.vs, '新しい形の戦歴ができている');
  assert.deepEqual([room.players[uid].wins, room.players[uid].losses], [1, 3]);
  await context.close();
});

test('先攻を選ぶ: 選んだ人は、配信に映す画面やスマホの「次の対決」にも先に振る人として出る。始めるか次へ進むと選択は消える', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa'], ['たろ', 'akaoni']], { name: 'おやま', table: '2' });
  const [ua, ub] = [await uidOf(kids[0].page), await uidOf(kids[1].page)];
  const stagePage = await context.newPage();
  await stagePage.goto(`${url}/index.html?mock=1&room=${code}&stage=1&quick=1`);
  const stageLeft = stagePage.locator('#screen-stage .arena .fighter.host .fname');
  await stageLeft.filter({ hasText: 'おやま' }).waitFor({ state: 'visible', ...T }); // ふだんは配信者が先
  // 列の2番目の たろ を先攻に選ぶ(先頭の うさ ではない)
  await host.click(`#lineup [data-first="${ub}"]`);
  await host.locator(`#lineup [data-first="${ub}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T });
  assert.equal((await settingsOf(host, code)).pick, ub);
  await stageLeft.filter({ hasText: 'たろ' }).waitFor({ state: 'visible', ...T });
  await host.locator('#screen-host .arena .fighter.host .fname').filter({ hasText: 'たろ' }).waitFor({ state: 'visible', ...T });
  await kids[0].page.locator('#screen-listener .arena .fighter.host .fname').filter({ hasText: 'たろ' }).waitFor({ state: 'visible', ...T });
  assert.equal(await stagePage.locator('#screen-stage .arena .fighter.child .fname').innerText(), 'おやま');
  // 始めると、選んだとおり たろ が親。選択は消える
  await fixDice(host, diceSeq([1, 2, 3])); // たろ(親)ヒフミ → おやま・うさ の勝ち
  await host.click('#start-match');
  await kids[1].page.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  let room = await readRoom(host, code);
  assert.deepEqual([room.state.match.puid, room.state.match.uids], [ub, ['host', ua]]);
  assert.equal(room.settings.pick, undefined);
  assert.equal(room.settings.first, 'guest', '次からも挑戦者が先');
  await kids[1].page.click('#listener-roll');
  await host.locator('#next-match').waitFor({ state: 'visible', ...T });
  // もう一回の並びで配信者を選んでから「次の挑戦者」へ進むと、その選択は持ち越さない
  await host.click('#lineup [data-first="host"]');
  await pollUntil(async () => (await settingsOf(host, code)).pick === 'host');
  await host.click('#next-match');
  await pollUntil(async () => (await settingsOf(host, code)).pick === undefined);
  await kids[0].page.click('#requeue');
  await host.locator(`#lineup [data-first="${ua}"][aria-pressed="true"]`).waitFor({ state: 'visible', ...T }); // 覚えている決まり(挑戦者が先)どおり
  await stageLeft.filter({ hasText: 'うさ' }).waitFor({ state: 'visible', ...T });
  await context.close();
});

test('「代わりに振る」が先に入ったあとに届いた、押したのが前の場面の「振る」要求は捨てる(2投ぶん進まない)', async () => {
  const { host, context, code, kids } = await setupMatch([['うさ', 'kappa']], {}, '&proxy=300');
  const kid = kids[0].page;
  const uid = await uidOf(kid);
  await fixDice(host, diceSeq([5, 5, 2], [1, 3, 6], [2, 4, 6], [4, 4, 4])); // 親 2の目 → うさ 役なし・役なし・4ゾロ
  await host.click('#start-match');
  await host.locator('#host-roll').waitFor({ state: 'visible', ...T });
  await host.click('#host-roll');
  await host.locator('#roll-for-child').waitFor({ state: 'visible', ...T });
  const seqBefore = (await readRoom(host, code)).state.seq; // うさ が「振る」を押したときの場面
  await host.click('#roll-for-child'); // 代わりに振る(1投目: 役なし)
  await pollUntil(async () => (await readRoom(host, code)).state.match.kids[uid].throws?.length === 1);
  const inject = (at) => kid.evaluate(([c, n]) => {
    const id = sessionStorage.getItem('chinchiro.uid');
    const db = JSON.parse(localStorage.getItem('chinchiro.mock.db'));
    db.rooms[c].actions = { [id]: { type: 'roll', at: n } };
    localStorage.setItem('chinchiro.mock.db', JSON.stringify(db));
    new BroadcastChannel('chinchiro-mock').postMessage({ type: 'change', tree: db });
  }, [code, at]);
  await inject(seqBefore); // 前の場面で押した要求が、遅れて届いた
  await host.waitForTimeout(600);
  let room = await readRoom(host, code);
  assert.equal(room.state.match.kids[uid].throws.length, 1, '古い要求では振らない');
  assert.equal(room.actions, undefined, '要求は消される');
  // いまの場面で押した要求は受け付ける(スマホの「振る」は、押したときの場面の番号を付けて送る)
  await kid.locator('#listener-roll').waitFor({ state: 'visible', ...T });
  await kid.click('#listener-roll');
  await pollUntil(async () => (await readRoom(host, code)).state.match.kids[uid].throws?.length === 2);
  await context.close();
});
