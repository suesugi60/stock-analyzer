// 主催者画面。
import { connect } from './net.mjs';
import { DELAYS, LIMITS, MAX_NUMBER, WINNERS_SHOWN } from './logic.mjs';
import { el, clear, renderBall, renderWinners, renderWaiting, toast, confirmDialog, letterOf } from './view.mjs';
import { playDraw, cancelDraw, canAnimate, reducedMotion } from './draw-show.mjs';
import { createDrawSound, soundVerdict } from './draw-sound.mjs';

const APP_VERSION = '2026-11-26'; // 「音を試す」の結果に出す版(音まわりを変えたら日付を進める)
const PASSWORD_KEY = 'bingo.v1.hostpw';
const FX_KEY = 'bingo.v1.host.fx';       // 抽選の演出('0' ならオフ)
const SOUND_KEY = 'bingo.v1.host.sound'; // 前の版が音のオン・オフを保存していた場所(いまは使わない。残っていたら消す)

const $ = (id) => document.getElementById(id);
const dom = {
  conn: $('host-conn'), login: $('login'), loginForm: $('login-form'), password: $('password'),
  setup: $('setup'), setupForm: $('setup-form'), newPassword: $('new-password'), newPassword2: $('new-password2'),
  setupBtn: $('setup-btn'), setupError: $('setup-error'),
  loginBtn: $('login-btn'), loginError: $('login-error'), panel: $('panel'),
  toggle: $('accepting-toggle'), totals: $('totals'), delay: $('delay-select'),
  requests: $('requests'), requestsEmpty: $('requests-empty'), approveAll: $('approve-all'),
  current: $('host-current'), drawnCount: $('host-drawn-count'), drawBtn: $('draw-btn'), undoBtn: $('undo-btn'),
  fxToggle: $('fx-toggle'), soundToggle: $('sound-toggle'), soundHint: $('sound-hint'),
  richToggle: $('rich-toggle'), winnerShow: $('winner-show'), winnerNames: $('winner-names'),
  board: $('board'), winnerStats: $('winner-stats'), winners: $('host-winners'), winnersNote: $('host-winners-note'),
  waitingList: $('host-waiting-list'), waitingEmpty: $('host-waiting-empty'), waitingNote: $('host-waiting-note'),
  waitingCount: $('host-waiting-count'),
  participants: $('participants'), participantsEmpty: $('participants-empty'),
  blockedBox: $('blocked-box'), blocked: $('blocked'),
};

function readPassword() { try { return localStorage.getItem(PASSWORD_KEY); } catch { return null; } }
function readSetting(key) { try { return localStorage.getItem(key); } catch { return null; } }
function saveSetting(key, value) { try { localStorage.setItem(key, value); } catch { /* 保存できなくても動く */ } }
function savePassword(value) { try { localStorage.setItem(PASSWORD_KEY, value); } catch { /* 保存できなくても動く */ } }
function forgetPassword() { try { localStorage.removeItem(PASSWORD_KEY); } catch { /* 同上 */ } }
function forgetSetting(key) { try { localStorage.removeItem(key); } catch { /* 同上 */ } }

let password = readPassword();
let needSetup = null;            // 合言葉をこれから決める必要があるか(null は未確認)
let online = false;
let authed = false;
let snap = null;                 // サーバーから届いた最新の全体
const editedCounts = new Map();  // 申請ID → 主催者が変えた枚数
const requestRows = new Map();   // 申請ID → 行の要素
let busyDraw = false;            // 二度押しで2つ引かないため
let fxOn = readSetting(FX_KEY) !== '0';       // 抽選の演出(最初はオン)
// 抽選の音は、開くたびに必ずオンで始める。オフにできるのは開いている間だけで、保存しない。
// (保存すると、ブラウザや端末を変えたとき・前にオフにしたのを忘れたときに「音が出ない」になる)
let soundOn = true;
forgetSetting(SOUND_KEY);
let manualCall = false;          // この端末で盤面から押した番号は、演出なしで出す
const drawSound = createDrawSound();
const HINT_DELAY_MS = 800;       // 押した直後は、音の出口が起きるまで一瞬かかる。その間に「まだ音を出せません」がちらつかないよう、少し待ってから出す
let hintTimer = null;
let rowLockUntil = 0;            // 申請の行が消えた直後は、許可・却下の押下を受け付けない
let rowLockTimer = null;
let retryTimer = null;           // 締め出し中の入り直し

const PASSWORD_MIN = 8;          // 画面から決める合言葉の長さ(サーバーと同じ値)
const ROW_LOCK_MS = 600;         // 行が消えて次の行が指の下に来たときの、二度押しを防ぐ時間
const LOCKED_RETRY_MS = 30000;   // 締め出されている間、この間隔で入り直しを試す

const AUTH_TEXT = {
  wrong: '合言葉が違います',
  locked: 'まちがいが続いたため、しばらく入れません。5分ほど待ってからお試しください',
};

const ERROR_TEXT = {
  not_found: 'その申請や参加者は、もうありません',
  cards_full: `カードの上限(${LIMITS.CARDS_MAX.toLocaleString()}枚)を超えるため許可できません`,
  bad_count: `枚数は1〜${LIMITS.COUNT_MAX}枚です`,
  person_full: `1人が持てるのは合計${LIMITS.PERSON_MAX}枚までです。枚数を減らして許可してください`,
  already_called: 'その番号はもう出ています',
  all_called: '75個すべて出ました',
  nothing_to_undo: '取り消す番号がありません',
};

const net = connect({
  onOpen(send) {
    // 合言葉を覚えていれば名乗る。なければ、これから決める必要があるかを尋ねる。
    if (password) send({ t: 'auth', password });
    else send({ t: 'host_status' });
    return true;
  },
  onMessage,
  onStatus(isOnline) { online = isOnline; render(); },
});

function onMessage(msg) {
  switch (msg.t) {
    case 'host': {
      const before = authed && snap ? snap.draws.length : null;
      const reachedBefore = authed && snap ? new Set(snap.waiting.list.map((e) => e.name)) : null;
      if (!authed) savePassword(password);
      authed = true;
      busyDraw = false;
      snap = msg;
      let show = Promise.resolve();
      if (before !== null && msg.draws.length === before + 1) {
        hideWinners(); // 前の番号の発表が出たままだと、抽選機がその下に隠れる
        // 新しい番号が1つ出た。ランダムに引いたとき(と、別の端末で出たとき)は抽選機を見せる。
        // 抽選機を見せないとき(盤面から押した・演出オフ・動きを減らす設定)も、音がオンなら決定音だけは鳴らす。
        if (!manualCall && fxOn && canAnimate()) {
          // 「派手」のときは、番号が出る前に演出の強さ(金・虹)を見せる
          const tier = msg.fx === 'rich' ? (msg.tier || 0) : 0;
          show = playDraw({ n: msg.draws[msg.draws.length - 1], sound: soundOn ? drawSound : null, tier });
        } else if (soundOn) {
          drawSound.reveal();
        }
        // 「派手」のときは、この番号でビンゴした人を大きく出す(抽選の演出が終わってから)
        if (msg.fx === 'rich' && !reducedMotion()) {
          const seq = msg.draws.length;
          const fresh = msg.winners.filter((w) => w.at === seq);
          if (fresh.length > 0) show.then(() => { if (snap && snap.draws.length === seq) showWinners(fresh); });
        }
      } else if (before !== null && msg.draws.length < before) {
        cancelDraw(); // 取り消し・次のゲーム・リセット
        hideWinners();
      }
      manualCall = false;
      // 新しくリーチになった人を知らせる。抽選の演出が出ている間は待つ(番号より先に分からないように)。
      if (reachedBefore !== null) {
        const fresh = msg.waiting.list.map((e) => e.name).filter((name) => !reachedBefore.has(name));
        if (fresh.length > 0) {
          const names = fresh.slice(0, 3).join('、') + (fresh.length > 3 ? ` ほか${fresh.length - 3}人` : '');
          show.then(() => toast(`${names} さんがリーチ!`));
        }
      }
      break;
    }
    case 'req_add':
      if (!snap) return;
      if (!snap.requests.some((r) => r.id === msg.req.id)) snap.requests.push(msg.req);
      break;
    case 'req_del':
      if (!snap) return;
      snap.requests = snap.requests.filter((r) => r.id !== msg.id);
      editedCounts.delete(msg.id);
      break;
    case 'player': {
      if (!snap) return;
      const i = snap.players.findIndex((p) => p.pid === msg.player.pid);
      if (i >= 0) snap.players[i] = msg.player;
      else snap.players.push(msg.player);
      snap.players.sort((a, b) => a.pid - b.pid);
      break;
    }
    case 'host_status':
      needSetup = msg.setup;
      break;
    case 'auth_fail':
      authed = false;
      snap = null;
      clearTimeout(retryTimer);
      if (msg.reason === 'unset') {
        // まだ誰も合言葉を決めていない。決める画面へ。
        password = null;
        forgetPassword();
        needSetup = true;
        dom.loginError.hidden = true;
        break;
      }
      needSetup = false;
      if (msg.reason === 'locked' && password) {
        // 合言葉は合っているかもしれない(同じ接続元の他人の間違いでも締め出される)。
        // 消さずに持っておき、締め出しが解けたら自動で入り直す。
        retryTimer = setTimeout(() => { if (!authed && password) net.send({ t: 'auth', password }); }, LOCKED_RETRY_MS);
      } else {
        password = null;
        forgetPassword();
      }
      dom.loginError.textContent = AUTH_TEXT[msg.reason] || '入れませんでした';
      dom.loginError.hidden = false;
      break;
    case 'error':
      busyDraw = false;
      manualCall = false;
      dom.setupBtn.disabled = false;
      if (msg.code === 'already_set') {
        // ほかの人が先に決めた(または Cloudflare の設定で決まっている)
        if (!authed) password = null;
        needSetup = false;
        dom.loginError.textContent = 'すでに合言葉が決まっています。合言葉を入れてください';
        dom.loginError.hidden = false;
        break;
      }
      if (msg.code === 'bad_password') {
        dom.setupError.textContent = `合言葉は${PASSWORD_MIN}文字以上にしてください`;
        dom.setupError.hidden = false;
        break;
      }
      // 許可・却下が通らなかった行を、また押せるようにする
      for (const row of requestRows.values()) setRowBusy(row, false);
      // 接続し直したあとなど、主催者として扱われていなければ名乗り直す
      if (msg.code === 'forbidden' && password) { net.send({ t: 'auth', password }); return; }
      toast(ERROR_TEXT[msg.code] || 'うまくいきませんでした。もう一度お試しください');
      break;
    default:
      return;
  }
  render();
}

// ---- 描画 ----

function render() {
  dom.conn.textContent = online ? '接続中' : '再接続中…';
  dom.conn.classList.toggle('off', !online);

  const showPanel = authed && snap !== null;
  const showSetup = !showPanel && needSetup === true;
  // 合言葉の入力を出すのは、決める必要がないと分かっていて、まだ入っていないとき。
  // 名乗っている最中(合言葉を覚えていて、エラーも出ていない)は出さない。
  const waiting = password !== null && dom.loginError.hidden;
  dom.panel.hidden = !showPanel;
  dom.setup.hidden = !showSetup;
  dom.login.hidden = showPanel || showSetup || waiting || (needSetup === null && dom.loginError.hidden);
  dom.loginBtn.disabled = false;
  renderSound();
  if (!showPanel) return;

  // 受付
  dom.toggle.setAttribute('aria-pressed', String(snap.accepting));
  dom.toggle.textContent = snap.accepting ? '受付中(押すと締め切る)' : '締め切り中(押すと受付を始める)';
  dom.toggle.classList.toggle('on', snap.accepting);
  const cardTotal = snap.players.reduce((sum, p) => sum + p.cards, 0);
  dom.totals.textContent = `参加 ${snap.players.length}人 / カード ${cardTotal}枚 / 申請 ${snap.requests.length}件`;
  if (document.activeElement !== dom.delay) dom.delay.value = String(snap.delay);

  dom.fxToggle.setAttribute('aria-pressed', String(fxOn));
  dom.fxToggle.textContent = `抽選の演出: ${fxOn ? 'オン' : 'オフ'}`;
  dom.richToggle.setAttribute('aria-pressed', String(snap.fx === 'rich'));
  dom.richToggle.textContent = `演出の派手さ: ${snap.fx === 'rich' ? '派手' : 'これまでどおり'}`;
  dom.richToggle.disabled = !online;
  if (snap.fx !== 'rich') hideWinners();
  renderRequests();
  renderNumbers();
  renderWinnersBox();
  renderPeople();
}

function requestRow(req) {
  const row = el('div', { class: 'req', dataset: { id: req.id } },
    el('span', { class: 'req-name', text: req.name }),
    el('span', { class: 'req-stepper' },
      el('button', { type: 'button', class: 'step req-minus', 'aria-label': '1枚へらす', text: '−' }),
      el('span', { class: 'req-count', text: String(req.count) }),
      el('span', { class: 'req-unit', text: '枚' }),
      el('button', { type: 'button', class: 'step req-plus', 'aria-label': '1枚ふやす', text: '＋' })),
    el('span', { class: 'req-actions' },
      el('button', { type: 'button', class: 'btn small primary approve', text: '許可' }),
      el('button', { type: 'button', class: 'btn small ghost reject', text: '却下' }),
      el('button', { type: 'button', class: 'btn small ghost req-block', text: 'ブロック' })));
  return row;
}

function rowsLocked() { return performance.now() < rowLockUntil; }

// 行ごとの「返事待ち」。許可・却下を押した行は、返事が来るまで押せない。
function setRowBusy(row, busy) {
  row.classList.toggle('busy', busy);
  syncRowButtons(row);
}

function syncRowButtons(row) {
  const disabled = row.classList.contains('busy') || rowsLocked();
  for (const button of row.querySelectorAll('.approve, .reject')) button.disabled = disabled;
}

// 行が消えると、下の行が同じ場所に上がってくる(許可・却下のほか、リスナーの取り消しや
// 別の端末の操作でも起きる)。続けて押された分が別の人に効かないよう、少しの間すべての行を押せなくする。
function lockRows() {
  rowLockUntil = performance.now() + ROW_LOCK_MS;
  clearTimeout(rowLockTimer);
  rowLockTimer = setTimeout(() => { for (const row of requestRows.values()) syncRowButtons(row); }, ROW_LOCK_MS + 20);
}

function renderRequests() {
  const ids = new Set(snap.requests.map((r) => r.id));
  for (const [id, row] of requestRows) {
    if (ids.has(id)) continue;
    row.remove();
    requestRows.delete(id);
    lockRows();
  }
  let previous = null;
  for (const req of snap.requests) {
    let row = requestRows.get(req.id);
    if (!row) { row = requestRow(req); requestRows.set(req.id, row); }
    row.querySelector('.req-count').textContent = String(editedCounts.get(req.id) ?? req.count);
    // 届いた順に並べる(すでに正しい位置なら動かさない)
    const expected = previous ? previous.nextSibling : dom.requests.firstChild;
    if (expected !== row) dom.requests.insertBefore(row, expected);
    syncRowButtons(row);
    previous = row;
  }
  dom.requestsEmpty.hidden = snap.requests.length > 0;
  dom.approveAll.disabled = snap.requests.length === 0 || !online;
}

function renderNumbers() {
  const draws = snap.draws;
  const latest = draws.length > 0 ? draws[draws.length - 1] : null;
  if (latest === null) {
    dom.current.className = 'ball big empty';
    dom.current.removeAttribute('data-letter');
    dom.current.textContent = '–';
    dom.drawnCount.textContent = 'まだ番号は出ていません';
  } else {
    const ball = renderBall(latest, 'big');
    dom.current.className = ball.className;
    dom.current.dataset.letter = ball.dataset.letter;
    dom.current.textContent = String(latest);
    dom.drawnCount.textContent = `${draws.length}個目`;
  }
  const called = new Set(draws);
  // 出るとビンゴになる人がいる番号(全参加者の待ち番号)
  const awaited = new Set(snap.players.flatMap((p) => p.waits));
  for (const button of dom.board.querySelectorAll('.num')) {
    const isCalled = called.has(Number(button.dataset.n));
    button.classList.toggle('called', isCalled);
    button.classList.toggle('awaited', !isCalled && awaited.has(Number(button.dataset.n)));
    button.classList.toggle('latest', Number(button.dataset.n) === latest);
    button.disabled = isCalled || !online;
  }
  dom.drawBtn.disabled = !online || busyDraw || draws.length >= MAX_NUMBER;
  dom.undoBtn.disabled = !online || draws.length === 0;
}

function renderWinnersBox() {
  const bingo = snap.players.reduce((sum, p) => sum + p.bingo, 0);
  const reach = snap.players.reduce((sum, p) => sum + p.reach, 0);
  dom.winnerStats.textContent = `ビンゴ ${bingo}枚 / リーチ ${reach}枚`;
  renderWinners(dom.winners, snap.winners);
  dom.winnersNote.hidden = snap.winners.length < WINNERS_SHOWN;
  renderWaiting(dom.waitingList, dom.waitingNote, snap.waiting);
  dom.waitingEmpty.hidden = snap.waiting.list.length > 0;
  dom.waitingCount.textContent = `${snap.waiting.total}人`;
}

// ビンゴに近い順。まだビンゴしていないカードのうち、いちばん近い1枚で比べる。
// 同じ近さなら、その近さのカードが多い人、穴が多い人、先に参加した人の順。
// 全カードがビンゴ済みの人は最後。
function byCloseness(a, b) {
  const na = a.need === null ? Infinity : a.need;
  const nb = b.need === null ? Infinity : b.need;
  return (na - nb) || (b.near - a.near) || (b.holes - a.holes) || (a.pid - b.pid);
}

function renderPeople() {
  clear(dom.participants);
  for (const p of [...snap.players].sort(byCloseness)) {
    const status = el('span', { class: 'p-status' });
    if (p.bingo > 0) status.appendChild(el('span', { class: 'chip chip-bingo', text: `ビンゴ ${p.bingo}` }));
    let detail = null;
    if (p.need !== null) {
      const many = p.near > 1 ? ` ×${p.near}枚` : '';
      const text = p.need === 1 ? `リーチ あと1つ${many}` : `あと${p.need}つ${many}`;
      status.appendChild(el('span', { class: p.need === 1 ? 'chip chip-reach p-near' : 'chip p-near', text }));
      detail = el('span', { class: 'p-detail', text: `カード${p.no}・穴 ${p.holes}個` });
    }
    const waits = p.waits.length > 0 ? el('span', { class: 'p-waits', text: `待ち ${p.waits.join('・')}` }) : null;
    dom.participants.appendChild(el('div', { class: 'participant', dataset: { pid: p.pid } },
      el('span', { class: 'p-name', text: p.name }),
      el('span', { class: 'p-cards', text: `${p.cards}枚` }),
      status,
      detail,
      waits,
      el('button', { type: 'button', class: 'btn small ghost block', text: 'ブロック' })));
  }
  dom.participantsEmpty.hidden = snap.players.length > 0;

  clear(dom.blocked);
  for (const b of snap.blocked) {
    dom.blocked.appendChild(el('div', { class: 'blocked-row', dataset: { pid: b.pid } },
      el('span', { class: 'p-name', text: b.name }),
      el('button', { type: 'button', class: 'btn small ghost unblock', text: '解除' })));
  }
  dom.blockedBox.hidden = snap.blocked.length === 0;
}

// ---- 操作 ----

dom.loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = dom.password.value;
  if (value === '') return;
  password = value;
  dom.loginError.hidden = true;
  dom.loginBtn.disabled = true;
  net.send({ t: 'auth', password });
});

dom.setupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = dom.newPassword.value;
  let problem = null;
  if (Array.from(value).length < PASSWORD_MIN) problem = `合言葉は${PASSWORD_MIN}文字以上にしてください`;
  else if (value !== dom.newPassword2.value) problem = '2つの入力が同じではありません。もう一度入れてください';
  if (problem) {
    dom.setupError.textContent = problem;
    dom.setupError.hidden = false;
    return;
  }
  dom.setupError.hidden = true;
  dom.setupBtn.disabled = true;
  password = value;
  net.send({ t: 'setup', password });
});

$('logout').addEventListener('click', () => {
  forgetPassword();
  location.reload();
});

dom.toggle.addEventListener('click', () => { net.send({ t: 'accepting', on: !snap.accepting }); });
dom.delay.addEventListener('change', () => { net.send({ t: 'delay', sec: Number(dom.delay.value) }); });

dom.requests.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  const row = event.target.closest('.req');
  if (!button || !row) return;
  const id = Number(row.dataset.id);
  const req = snap.requests.find((r) => r.id === id);
  if (!req) return;
  const count = editedCounts.get(id) ?? req.count;
  if (button.classList.contains('req-minus') || button.classList.contains('req-plus')) {
    // 増やせるのは、その人の合計が上限になるところまで
    const held = (snap.players.find((p) => p.pid === req.pid) || { cards: 0 }).cards;
    const most = Math.max(1, Math.min(LIMITS.COUNT_MAX, LIMITS.PERSON_MAX - held));
    const next = Math.min(most, Math.max(1, count + (button.classList.contains('req-plus') ? 1 : -1)));
    editedCounts.set(id, next);
    row.querySelector('.req-count').textContent = String(next);
  } else if (button.classList.contains('approve') || button.classList.contains('reject')) {
    if (rowsLocked()) return;
    setRowBusy(row, true);
    if (button.classList.contains('approve')) net.send({ t: 'approve', id, count });
    else net.send({ t: 'reject', id });
  } else if (button.classList.contains('req-block')) {
    if (await confirmDialog(`${req.name} さんをブロックしますか?この申請は却下され、以後の申請も受け付けません。`, { ok: 'ブロックする' })) {
      net.send({ t: 'block', pid: req.pid });
    }
  }
});

dom.approveAll.addEventListener('click', async () => {
  const count = snap.requests.length;
  if (await confirmDialog(`届いている申請 ${count}件を、申請どおりの枚数ですべて許可しますか?`, { ok: 'すべて許可' })) {
    net.send({ t: 'approve_all' });
  }
});

dom.fxToggle.addEventListener('click', () => {
  fxOn = !fxOn;
  saveSetting(FX_KEY, fxOn ? '1' : '0');
  render();
});

// ---- 派手な演出 ----

// ビンゴした人を大きく出す。名前は 3 人まで(同じ人の 2 枚目以降はまとめる)。押すか、少し待つと消える。
let winnerTimer = null;
function showWinners(list) {
  const names = [...new Set(list.map((w) => w.name))];
  const rank = Math.min(...list.map((w) => w.rank));
  const shown = names.slice(0, 3).join('、') + (names.length > 3 ? ` ほか${names.length - 3}人` : '');
  dom.winnerNames.textContent = `${rank}位 ${shown} さん`;
  dom.winnerShow.hidden = true; // 出し直して、動きを最初からやり直す
  void dom.winnerShow.offsetWidth;
  dom.winnerShow.hidden = false;
  if (soundOn) drawSound.fanfare();
  clearTimeout(winnerTimer);
  winnerTimer = setTimeout(hideWinners, 5000);
}
function hideWinners() { clearTimeout(winnerTimer); dom.winnerShow.hidden = true; }
dom.winnerShow.addEventListener('click', hideWinners);

// 演出の派手さ(部屋全体の設定)。押すと、全員の画面がすぐ切り替わる。
dom.richToggle.addEventListener('click', () => {
  if (!snap) return;
  net.send({ t: 'fx', mode: snap.fx === 'rich' ? 'plain' : 'rich' });
});

// 音のスイッチと、「まだ音を出せません」の案内。音を出せるかどうかが変わるたびに呼ばれる。
function soundBlocked() { return !dom.panel.hidden && soundOn && !drawSound.ready(); }
function renderSound() {
  dom.soundToggle.setAttribute('aria-pressed', String(soundOn));
  dom.soundToggle.textContent = `抽選の音: ${soundOn ? 'オン' : 'オフ'}`;
  dom.soundToggle.classList.toggle('off', !soundOn); // オフ中は目立たせる(切ったのを忘れないように)
  if (!soundBlocked()) {
    clearTimeout(hintTimer);
    hintTimer = null;
    dom.soundHint.hidden = true;
  } else if (dom.soundHint.hidden && hintTimer === null) {
    hintTimer = setTimeout(() => { hintTimer = null; dom.soundHint.hidden = !soundBlocked(); }, HINT_DELAY_MS);
  }
}
drawSound.onChange(renderSound);

dom.soundToggle.addEventListener('click', () => {
  soundOn = !soundOn;
  // 押した操作のうちに音を出せる状態にし、鳴ることをその場で確かめられるようにする
  if (soundOn) { drawSound.unlock(); drawSound.confirm(); } else drawSound.stop();
  render();
});

// 「音を試す」: 確認の音を鳴らし、実際に出口へ音が出たかを測って、結果を見せる。
// 「アプリは音を出しているのに聞こえない(端末の設定)」のか「ブラウザが音を止めている」のかを、その場で切り分ける。
function showSoundResult(d) {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const v = soundVerdict(d, { ios });
  $('sound-result').dataset.kind = v.kind;
  $('sound-result-title').textContent = v.title;
  $('sound-result-body').textContent = v.body;
  const detail = [
    `版 ${APP_VERSION}`, `出口 ${d.state}`, `信号 ${d.peak.toFixed(2)}`, `${d.sampleRate}Hz`, `再生扱い ${d.session}`, `無音ループ ${d.loop}`,
    `音のスイッチ ${soundOn ? 'オン' : 'オフ'}`, d.error ? `エラー ${d.error}` : '', navigator.userAgent.slice(0, 140),
  ].filter(Boolean).join(' ・ ');
  $('sound-result-detail').textContent = detail;
  $('sound-result').hidden = false;
  $('sound-result-close').focus();
}
$('sound-result-close').addEventListener('click', () => { $('sound-result').hidden = true; });

$('sound-test').addEventListener('click', async () => {
  drawSound.unlock();
  drawSound.confirm();
  $('sound-test').disabled = true;
  try { showSoundResult(await drawSound.measure()); } finally { $('sound-test').disabled = false; }
});

// ブラウザは、画面を押すなどの操作のあとでないと音を出せない。どこを押しても・どのキーを打っても、音を出せる状態にする。
// (電話や別のアプリのあとで音の出口が止まっていても、次に押したときに起こす)
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(type, () => { if (soundOn) drawSound.unlock(); }, { passive: true, capture: true });
}
// 別の画面から戻ってきたときも、止まっていれば起こす
document.addEventListener('visibilitychange', () => { if (soundOn && document.visibilityState === 'visible') drawSound.wake(); });
window.addEventListener('pageshow', () => { if (soundOn) drawSound.wake(); });

dom.drawBtn.addEventListener('click', () => {
  if (soundOn) drawSound.unlock();
  busyDraw = true;
  dom.drawBtn.disabled = true;
  net.send({ t: 'draw' });
  setTimeout(() => { if (busyDraw) { busyDraw = false; render(); } }, 3000);
});

dom.undoBtn.addEventListener('click', async () => {
  const latest = snap.draws[snap.draws.length - 1];
  if (await confirmDialog(`直前の番号「${latest}」を取り消しますか?この番号で成立したビンゴも取り消されます。`, { ok: '取り消す' })) {
    net.send({ t: 'undo' });
  }
});

dom.board.addEventListener('click', (event) => {
  const button = event.target.closest('.num');
  if (!button || button.disabled) return;
  manualCall = true;
  net.send({ t: 'call', n: Number(button.dataset.n) });
});

dom.participants.addEventListener('click', async (event) => {
  const button = event.target.closest('.block');
  if (!button) return;
  const pid = Number(button.closest('.participant').dataset.pid);
  const player = snap.players.find((p) => p.pid === pid);
  if (!player) return;
  if (await confirmDialog(`${player.name} さんをブロックしますか?カード ${player.cards}枚は削除され、以後の申請も受け付けません。`, { ok: 'ブロックする' })) {
    net.send({ t: 'block', pid });
  }
});

dom.blocked.addEventListener('click', (event) => {
  const button = event.target.closest('.unblock');
  if (!button) return;
  net.send({ t: 'unblock', pid: Number(button.closest('.blocked-row').dataset.pid) });
});

$('new-round').addEventListener('click', async () => {
  if (await confirmDialog('次のゲームを始めますか?番号とビンゴの記録が消えます。カードと参加者はそのまま残ります。', { ok: '次のゲームへ' })) {
    net.send({ t: 'new_round' });
  }
});

$('reset-all').addEventListener('click', async () => {
  if (await confirmDialog('すべてリセットしますか?番号・カード・申請・参加者がすべて消えます。元には戻せません。', { ok: 'すべて消す' })) {
    net.send({ t: 'reset_all' });
  }
});

// ---- 開始 ----

for (const sec of DELAYS) {
  dom.delay.appendChild(el('option', { value: String(sec), text: sec === 0 ? '遅らせない' : `${sec}秒おくらせる` }));
}
// 盤面: 列(B/I/N/G/O)ごとに15個
for (let n = 1; n <= MAX_NUMBER; n++) {
  dom.board.appendChild(el('button', { type: 'button', class: `num col-${letterOf(n)}`, dataset: { n }, text: String(n) }));
}

render();
