// リスナー画面。
import { connect } from './net.mjs';
import {
  analyzeCard, cardState, summarizeCards, normalizeName, isValidCount, isValidToken, LIMITS, WINNERS_SHOWN,
  FEW_CARDS, showReachBanner, bigCelebration,
} from './logic.mjs';
import { el, clear, renderBall, renderCard, renderMini, renderWinners, renderWaiting, toast, confirmDialog, letterOf } from './view.mjs';
import { playDraw, cancelDraw, canAnimate, reducedMotion } from './draw-show.mjs';
import { createDrawSound } from './draw-sound.mjs';

const TOKEN_KEY = 'bingo.v1.token';
const EMPTY_YOU = { name: null, blocked: false, pending: null, rejected: false, cards: [] };

const $ = (id) => document.getElementById(id);
const dom = {
  conn: $('conn'), current: $('current'), drawnCount: $('drawn-count'),
  status: $('status'), form: $('form'), nameRow: $('name-row'), name: $('name'), count: $('count'),
  requestBtn: $('request-btn'), moreClose: $('more-close'), cancelBtn: $('cancel-btn'), moreBtn: $('more-btn'),
  storageNote: $('storage-note'), mine: $('mine'), summary: $('summary'), cards: $('cards'),
  winnersBox: $('winners-box'), winners: $('winners'), winnersNote: $('winners-note'),
  waitingBox: $('waiting-box'), waitingList: $('waiting-list'), waitingNote: $('waiting-note'),
  historyBox: $('history-box'), history: $('history'),
  copyLink: $('copy-link'), linkText: $('link-text'), celebrate: $('celebrate'),
  soundToggle: $('sound-toggle'), soundHint: $('sound-hint'), countLabel: $('count-label'),
  myLast: $('my-last'), myWaitsList: $('my-waits-list'), cardTools: $('card-tools'), viewMini: $('view-mini'), viewBig: $('view-big'),
  filters: $('filters'), cardsEmpty: $('cards-empty'), minis: $('minis'), cardView: $('card-view'), cardViewBody: $('card-view-body'),
  cutin: $('cutin'), cutinText: $('cutin-text'), pack: $('pack'), packCards: $('pack-cards'), packText: $('pack-text'),
};

// 抽選の音。開くたびに必ずオンで始める(保存しない)。ほかのアプリの音は止めず、端末の消音(マナーモード)には従う。
const drawSound = createDrawSound({ polite: true });
const HINT_DELAY_MS = 800; // 押した直後は、音の出口が起きるまで一瞬かかる。その間に案内がちらつかないよう、少し待ってから出す
let soundOn = true;
let hintTimer = null;

const state = {
  ready: false,      // 最初の状態を受け取ったか
  online: false,
  accepting: false,
  delay: 0,          // 反映の遅れ(秒)
  draws: [],         // サーバーが発表した番号(すべて)
  shown: 0,          // そのうち、画面に見せてよい個数
  winners: [],
  waiting: { list: [], total: 0 }, // リーチの人(画面に見せている分)
  you: EMPTY_YOU,
  fx: 'rich',        // 演出の派手さ(部屋全体の設定): 'rich'(派手) / 'plain'(これまでどおり)
  moreOpen: false,   // 「追加で申請する」を開いているか
  sending: false,    // 申請・取り消しの返事を待っているか
};

// ---- 複数枚を持つ人向けの見せ方 ----
const BIG_VIEW_MAX = FEW_CARDS; // これより多く持っていると、最初は小さく並べた一覧で見せる
const FILTERS = [['all', 'すべて'], ['bingo', 'ビンゴ'], ['reach', 'リーチ'], ['near', 'あと2つ']];
const WAITS_SHOWN = 12;    // 「出ればビンゴになる番号」に並べる数(待っているカードが多い順)。残りは「ほか◯個」
let cardView = null;       // 'big'(大きく) | 'mini'(一覧)。null は、まだ決めていない(最初の枚数で決める)
let cardFilter = 'all';    // 絞り込み
let openNo = null;         // 一覧から押して、大きく開いているカードの番号
let openNode = null;       // その要素
const miniNodes = new Map(); // カード番号 → 小さいカードの要素
let lastWaitsKey = '';

let token = null;
let net = null;
let linkToken = null;           // 引き継ぎリンクで渡された合い札(まだ切り替えていない)
const revealTimers = new Map(); // 何個目の番号か → タイマー
// 「何個目の番号まで出た時点か」→ リーチの人の一覧。まだ見せていない番号の分を、ここで待たせる。
const pendingWaiting = new Map();
let showingSeq = null;          // いま抽選の演出を見せている番号(何個目か)
let showToken = 0;              // 演出の打ち切りを見分けるための通し番号
const cardNodes = new Map();    // カード番号 → 要素
let knownBingo = null;          // 前回の描画でビンゴしていたカード番号(初回は null)
// ---- 派手な演出 ----
const tiers = new Map();        // 何個目の番号か → 番号が出る前の演出の強さ(0: ふつう / 1: 金 / 2: 虹)
let knownReach = null;          // 前回の描画でリーチだったカード番号(初回は null)
let knownCount = null;          // 前回の描画で持っていたカードの枚数(初回は null)
let fxShown = 0;                // 前回の描画で見せていた番号の個数(新しい番号が出たときだけ、リーチの合図を出す)
let lastShown = 0;

// ---- 合い札(このブラウザが誰かを示す秘密の文字列) ----

function readStored() {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

function store(value) {
  try { localStorage.setItem(TOKEN_KEY, value); return localStorage.getItem(TOKEN_KEY) === value; } catch { return false; }
}

function newToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// 引き継ぎリンク(#k=合い札)で開かれたら、その合い札を使う。アドレス欄からはすぐ消す。
// このブラウザにすでに別の合い札があるときは、まずそちらでつなぎ、
// カードや申請を持っているかを見てから切り替える(considerHandover)。
function resolveToken() {
  const match = /^#k=([0-9a-f]{64})$/.exec(location.hash);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const saved = readStored();
  const stored = isValidToken(saved) ? saved : null;

  let chosen = stored;
  if (match && !stored) chosen = match[1];
  else if (match && match[1] !== stored) linkToken = match[1];
  if (!chosen) chosen = newToken();
  if (!store(chosen)) dom.storageNote.hidden = false;
  return chosen;
}

// いまの合い札でカードも申請も持っていなければ、黙って切り替える。持っていれば確かめる。
async function considerHandover(candidate, you) {
  if (you.cards.length > 0 || you.pending !== null) {
    const have = you.cards.length > 0 ? `${you.name} さんのカード ${you.cards.length}枚` : `${you.name} さんの申請`;
    const ok = await confirmDialog(
      `このブラウザには ${have} が保存されています。引き継ぎリンクのカードに切り替えますか?(いまのカードは、このブラウザでは見られなくなります)`,
      { ok: '切り替える', cancel: 'いまのまま' });
    if (!ok) return;
  }
  token = candidate;
  if (!store(token)) dom.storageNote.hidden = false;
  knownBingo = null; // 切り替えた直後は祝わない
  knownReach = null;
  knownCount = null;
  state.moreOpen = false;
  net.send({ t: 'hello', token });
}

// ---- 反映の遅れ ----

function clearReveals() {
  for (const timer of revealTimers.values()) clearTimeout(timer);
  revealTimers.clear();
}

// 見せてよい番号が進んだら、そこまでの時点のリーチの一覧に切り替える。
function advanceWaiting() {
  let best = -1;
  for (const seq of pendingWaiting.keys()) if (seq <= state.shown && seq > best) best = seq;
  if (best >= 0) state.waiting = pendingWaiting.get(best);
  for (const seq of [...pendingWaiting.keys()]) if (seq <= state.shown) pendingWaiting.delete(seq);
}

// 見せている途中の演出を打ち切る。その番号は、演出の続きとしては出さない。
function stopShow() {
  showToken++;
  showingSeq = null;
  cancelDraw();
}

// seq 個目の番号を見せる。抽選機の演出を挟み、終わってから穴を開ける。
function reveal(seq) {
  revealTimers.delete(seq);
  if (seq > state.draws.length || seq <= state.shown) { render(); return; }
  // 前の番号の演出がまだ続いていたら、その番号は先に出してしまう
  if (showingSeq !== null && showingSeq < seq && showingSeq <= state.draws.length) {
    state.shown = Math.max(state.shown, showingSeq);
    advanceWaiting();
  }
  const token = ++showToken;
  showingSeq = seq;
  render();
  // 抽選機を見せない端末(動きを減らす設定)でも、画面を開いていれば、番号が出たときの音だけは鳴らす
  const animated = canAnimate();
  if (!animated && soundOn && document.visibilityState === 'visible') drawSound.reveal();
  // 「派手」のときは、番号が出る前に演出の強さ(金・虹)を見せる
  const tier = state.fx === 'rich' ? (tiers.get(seq) || 0) : 0;
  tiers.delete(seq);
  playDraw({ n: state.draws[seq - 1], sound: soundOn ? drawSound : null, tier }).then(() => {
    if (token !== showToken) return; // 取り消しや取り直しで打ち切られた
    showingSeq = null;
    if (seq <= state.draws.length && seq > state.shown) { state.shown = seq; advanceWaiting(); }
    render();
  });
}

function scheduleReveal(seq, waitMs) {
  clearTimeout(revealTimers.get(seq));
  if (waitMs <= 0) { revealTimers.delete(seq); reveal(seq); return; }
  revealTimers.set(seq, setTimeout(() => reveal(seq), waitMs));
}

// ---- サーバーからのメッセージ ----

const ERROR_TEXT = {
  closed: 'いまは受付していません',
  already_pending: 'すでに申請中です',
  bad_name: '名前は1〜20文字で入れてください',
  bad_count: `枚数は1〜${LIMITS.COUNT_MAX}枚で入れてください`,
  person_full: `1人が持てるのは合計${LIMITS.PERSON_MAX}枚までです`,
  blocked: '申請できません',
  busy: '混み合っています。少し待ってからもう一度お試しください',
  no_pending: '取り消せる申請がありません',
};

function onMessage(msg) {
  switch (msg.t) {
    case 'state': {
      clearReveals();
      stopShow();
      state.ready = true;
      state.fx = msg.fx === 'plain' ? 'plain' : 'rich';
      tiers.clear();
      state.accepting = msg.accepting;
      state.delay = msg.delay;
      state.draws = msg.draws;
      state.winners = msg.winners;
      state.you = msg.you;
      state.sending = false;
      // 最後の1個だけ、発表からの経過時間に応じて待つ。それ以前はすぐ見せる。
      const total = msg.draws.length;
      const wait = total > 0 && msg.lastAge !== null ? state.delay * 1000 - msg.lastAge : 0;
      pendingWaiting.clear();
      if (wait > 0 && state.shown < total) {
        state.shown = total - 1;
        // リーチの一覧も、最後の番号と一緒に出す(それまでは、いま見せている一覧のまま)
        pendingWaiting.set(total, msg.waiting);
        scheduleReveal(total, wait);
      } else {
        state.shown = total;
        state.waiting = msg.waiting;
      }
      if (linkToken) {
        const candidate = linkToken;
        linkToken = null;
        considerHandover(candidate, msg.you);
      }
      break;
    }
    case 'you':
      state.you = msg.you;
      state.sending = false;
      if (msg.you.pending !== null || msg.you.blocked) state.moreOpen = false;
      break;
    case 'draw':
      state.draws.length = Math.min(state.draws.length, msg.seq - 1);
      state.draws[msg.seq - 1] = msg.n;
      state.winners = state.winners.filter((w) => w.at < msg.seq).concat(msg.winners);
      pendingWaiting.set(msg.seq, msg.waiting);
      tiers.set(msg.seq, msg.tier === 1 || msg.tier === 2 ? msg.tier : 0);
      scheduleReveal(msg.seq, state.delay * 1000);
      return; // 描画は reveal がする
    case 'undo':
      clearTimeout(revealTimers.get(msg.seq));
      revealTimers.delete(msg.seq);
      if (showingSeq !== null && showingSeq >= msg.seq) stopShow();
      for (const seq of [...pendingWaiting.keys()]) if (seq >= msg.seq) pendingWaiting.delete(seq);
      state.draws.length = Math.min(state.draws.length, msg.seq - 1);
      state.winners = state.winners.filter((w) => w.at < msg.seq);
      state.shown = Math.min(state.shown, state.draws.length);
      break;
    case 'winners':
      state.winners = msg.winners;
      break;
    case 'waiting':
      // その時点の番号まで見せていれば、すぐ切り替える。まだなら、その番号が出るときまで待たせる。
      if (msg.seq <= state.shown) state.waiting = msg.waiting;
      else pendingWaiting.set(msg.seq, msg.waiting);
      break;
    case 'accepting':
      state.accepting = msg.on;
      break;
    case 'delay':
      state.delay = msg.sec;
      break;
    case 'fx':
      state.fx = msg.mode === 'plain' ? 'plain' : 'rich';
      break;
    case 'round':
      clearReveals();
      stopShow();
      pendingWaiting.clear();
      state.waiting = { list: [], total: 0 };
      state.draws = [];
      state.winners = [];
      state.shown = 0;
      break;
    case 'reset':
      clearReveals();
      stopShow();
      pendingWaiting.clear();
      state.waiting = { list: [], total: 0 };
      state.draws = [];
      state.winners = [];
      state.shown = 0;
      state.you = EMPTY_YOU;
      state.moreOpen = false;
      state.sending = false;
      break;
    case 'error':
      state.sending = false;
      toast(ERROR_TEXT[msg.code] || 'うまくいきませんでした。もう一度お試しください');
      break;
    default:
      return;
  }
  render();
}

// ---- 描画 ----

function render() {
  const you = state.you;
  const called = new Set(state.draws.slice(0, state.shown));
  const hasCards = you.cards.length > 0;

  // 接続
  dom.conn.textContent = state.online ? '接続中' : '再接続中…';
  dom.conn.classList.toggle('off', !state.online);

  // いまの番号
  const latest = state.shown > 0 ? state.draws[state.shown - 1] : null;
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
    dom.drawnCount.textContent = `${state.shown}個目`;
    if (state.shown !== lastShown) {
      dom.current.classList.remove('flash');
      void dom.current.offsetWidth; // 動きをやり直す
      dom.current.classList.add('flash');
    }
  }
  lastShown = state.shown;

  // これまでの番号(新しい順)
  clear(dom.history);
  for (let i = state.shown - 1; i >= 0; i--) {
    dom.history.appendChild(renderBall(state.draws[i], 'small'));
    dom.history.appendChild(document.createTextNode(' '));
  }
  dom.historyBox.hidden = state.shown === 0;

  // 申請まわり
  const most = countMax(); // あと何枚まで申請できるか
  const canAsk = state.ready && !you.blocked && you.pending === null && most > 0;
  const showForm = canAsk && (!hasCards || state.moreOpen);
  let status = '';
  if (!state.ready) status = '接続しています…';
  else if (you.blocked) status = '申請できません';
  else if (you.pending !== null) status = `主催者の許可を待っています(${you.pending}枚)`;
  else if (!hasCards) {
    if (you.rejected) status = state.accepting ? '今回は見送られました。もう一度申請できます' : '今回は見送られました。いまは受付していません';
    else if (!state.accepting) status = 'いまは受付していません。配信で受付が始まるまでお待ちください';
    else status = '名前とほしい枚数を入れて申請してください。主催者が許可するとカードが届きます';
  } else if (state.moreOpen && !state.accepting) status = 'いまは受付していません';
  dom.status.textContent = status;
  dom.status.hidden = status === '';

  dom.form.hidden = !showForm;
  dom.countLabel.textContent = `ほしい枚数(1〜${Math.max(1, most)})`;
  dom.count.max = String(Math.max(1, most));
  if (showForm && Number(dom.count.value) > most && document.activeElement !== dom.count) dom.count.value = String(Math.max(1, most));
  dom.nameRow.hidden = hasCards; // カードを持ったら名前は変えられない
  if (!hasCards && you.name && dom.name.value === '' && document.activeElement !== dom.name) dom.name.value = you.name;
  dom.requestBtn.disabled = !state.online || !state.accepting || state.sending;
  dom.requestBtn.textContent = hasCards ? '追加で申請する' : '申請する';
  dom.moreClose.hidden = !hasCards;
  dom.cancelBtn.hidden = !(state.ready && you.pending !== null && !you.blocked);
  dom.cancelBtn.disabled = !state.online || state.sending;
  dom.moreBtn.hidden = !(canAsk && hasCards && !state.moreOpen && state.accepting);
  // 出すものが何もなければ枠ごと隠す。「追加で申請する」だけなら枠なしで小さく出す。
  const entry = $('entry');
  const onlyMore = status === '' && dom.form.hidden && dom.cancelBtn.hidden && dom.storageNote.hidden;
  entry.hidden = onlyMore && dom.moreBtn.hidden;
  entry.classList.toggle('compact', onlyMore);
  dom.moreBtn.classList.toggle('small', onlyMore);

  // カード
  const nowBingo = new Set();
  const analyzed = you.cards.map((card) => {
    const a = analyzeCard(card.numbers, called);
    if (a.lines > 0) nowBingo.add(card.no);
    return { card, a, group: cardState(a) };
  });
  // ビンゴ → あと少しの順 → 配られた順
  analyzed.sort((x, y) => (x.a.need - y.a.need) || (x.card.no - y.card.no));

  // 見せ方: 枚数が多ければ最初は一覧。カードが無くなったら(すべてリセットなど)決め直す
  if (!hasCards) { cardView = null; cardFilter = 'all'; openNo = null; }
  else if (cardView === null) cardView = you.cards.length > BIG_VIEW_MAX ? 'mini' : 'big';
  const visible = analyzed.filter((x) => cardFilter === 'all' || x.group === cardFilter);
  const same = (node, card) => node.dataset.numbers === card.numbers.join(',');

  // 大きい表示
  const keep = new Set();
  if (cardView === 'big') {
    for (const { card } of visible) {
      keep.add(card.no);
      let node = cardNodes.get(card.no);
      // 別のカードに入れ替わっていたら作り直す(すべてリセットのあとなど)
      if (node && !same(node, card)) { node.remove(); node = null; }
      const fresh = renderCard(card, called, node || null);
      fresh.dataset.numbers = card.numbers.join(',');
      cardNodes.set(card.no, fresh);
      dom.cards.appendChild(fresh); // 並べ替えも兼ねる
    }
  }
  for (const [no, node] of cardNodes) if (!keep.has(no)) { node.remove(); cardNodes.delete(no); }

  // 一覧(小さいカード)
  const keepMini = new Set();
  if (cardView === 'mini') {
    for (const { card } of visible) {
      keepMini.add(card.no);
      let node = miniNodes.get(card.no);
      if (node && !same(node, card)) { node.remove(); node = null; }
      const fresh = renderMini(card, called, latest, node || null);
      fresh.dataset.numbers = card.numbers.join(',');
      miniNodes.set(card.no, fresh);
      dom.minis.appendChild(fresh);
    }
  }
  for (const [no, node] of miniNodes) if (!keepMini.has(no)) { node.remove(); miniNodes.delete(no); }
  dom.cards.hidden = cardView !== 'big';
  dom.minis.hidden = cardView !== 'mini';
  dom.cardsEmpty.hidden = !(hasCards && visible.length === 0);

  // 一覧から押して開いたカード
  const opened = openNo === null ? null : you.cards.find((c) => c.no === openNo) || null;
  if (!opened) { openNo = null; openNode = null; clear(dom.cardViewBody); dom.cardView.hidden = true; }
  else {
    if (openNode && (Number(openNode.dataset.no) !== opened.no || !same(openNode, opened))) { openNode.remove(); openNode = null; }
    openNode = renderCard(opened, called, openNode);
    openNode.dataset.numbers = opened.numbers.join(',');
    if (openNode.parentNode !== dom.cardViewBody) { clear(dom.cardViewBody); dom.cardViewBody.appendChild(openNode); }
    dom.cardView.hidden = false;
  }

  dom.mine.hidden = !hasCards;
  if (hasCards) {
    const sum = summarizeCards(you.cards, called, latest);
    clear(dom.summary);
    dom.summary.appendChild(el('span', { class: 'summary-name', text: you.name }));
    dom.summary.appendChild(document.createTextNode(` さんのカード ${you.cards.length}枚${most === 0 ? '(上限)' : ''}`));
    if (sum.bingo > 0) dom.summary.appendChild(el('span', { class: 'chip chip-bingo', text: `ビンゴ ${sum.bingo}` }));
    if (sum.reach > 0) dom.summary.appendChild(el('span', { class: 'chip chip-reach', text: `リーチ ${sum.reach}` }));
    if (sum.near > 0) dom.summary.appendChild(el('span', { class: 'chip chip-near', text: `あと2つ ${sum.near}` }));

    // いまの番号が、自分のカードの何枚に入ったか
    if (latest === null) dom.myLast.textContent = 'まだ番号は出ていません';
    else dom.myLast.textContent = `いまの番号 ${letterOf(latest)}-${latest}: ${sum.hits > 0 ? `${sum.hits}枚に入りました` : 'どのカードにもありません'}`;

    // 出ればビンゴになる番号(待っているカードが多い順)。変わったときだけ作り直す
    const waitsKey = sum.waits.map((w) => `${w.n}x${w.count}`).join(',') || '-';
    if (waitsKey !== lastWaitsKey) {
      lastWaitsKey = waitsKey;
      clear(dom.myWaitsList);
      if (sum.waits.length === 0) dom.myWaitsList.appendChild(el('span', { class: 'note', text: 'リーチになると、ここに番号が出ます' }));
      for (const w of sum.waits.slice(0, WAITS_SHOWN)) {
        dom.myWaitsList.appendChild(el('span', { class: 'wait-item' },
          renderBall(w.n, 'small'),
          w.count > 1 ? el('span', { class: 'wait-count', text: `×${w.count}枚` }) : null));
      }
      if (sum.waits.length > WAITS_SHOWN) dom.myWaitsList.appendChild(el('span', { class: 'wait-count wait-more', text: `ほか ${sum.waits.length - WAITS_SHOWN} 個` }));
    }

    // 見せ方の切り替えと絞り込み(2 枚以上のとき)
    dom.cardTools.hidden = you.cards.length < 2;
    dom.viewMini.setAttribute('aria-pressed', String(cardView === 'mini'));
    dom.viewBig.setAttribute('aria-pressed', String(cardView === 'big'));
    const counts = { all: sum.total, bingo: sum.bingo, reach: sum.reach, near: sum.near };
    if (dom.filters.childElementCount === 0) {
      for (const [key] of FILTERS) dom.filters.appendChild(el('button', { type: 'button', class: 'filter-btn', dataset: { filter: key } }));
    }
    for (const button of dom.filters.children) {
      const key = button.dataset.filter;
      button.textContent = `${FILTERS.find(([k]) => k === key)[1]} ${counts[key]}`;
      button.setAttribute('aria-pressed', String(cardFilter === key));
    }
  } else {
    lastWaitsKey = '';
  }

  // ---- 自分に起きたことの演出 ----
  const rich = state.fx === 'rich' && !reducedMotion();

  // カードが届いた(開いた直後は出さない)
  if (state.ready) {
    if (rich && knownCount !== null && you.cards.length > knownCount) showPack(you.cards.length - knownCount);
    knownCount = you.cards.length;
  }

  // 新しくビンゴしたら祝う(開いた直後は祝わない)。「派手」のときは、順位も出して大きく祝う
  let celebrated = false;
  if (knownBingo !== null) {
    for (const no of nowBingo) {
      if (knownBingo.has(no)) continue;
      // 順位 = それより前の番号でビンゴした枚数 + 1(同じ番号でのビンゴは同じ順位)。一覧に入りきらないほど後なら出さない
      const earlier = state.winners.filter((w) => w.at < state.shown).length;
      const rank = earlier < WINNERS_SHOWN ? earlier + 1 : null;
      // 大きく祝うのは、自分の最初のビンゴ・3 位以内・カードが少ない人。たくさん持つ人の後半のビンゴは、短く祝う
      const big = rich && bigCelebration({ first: knownBingo.size === 0, rank, cards: you.cards.length });
      celebrate(big ? { rank } : null);
      celebrated = true;
      break;
    }
  }
  if (state.ready) knownBingo = nowBingo;

  // 新しい番号でリーチになったら合図を出す(ビンゴと重なったときは、ビンゴだけ)
  const reachNow = new Set(analyzed.filter((x) => x.group === 'reach').map((x) => x.card.no));
  if (state.ready) {
    if (rich && !celebrated && knownReach !== null && state.shown > fxShown) {
      // たくさん持つ人は番号のたびにどれかがリーチになるので、合図は最初のリーチだけ
      let fresh = false;
      for (const no of reachNow) if (!knownReach.has(no)) { fresh = true; break; }
      if (showReachBanner({ fresh, hadReach: knownReach.size > 0, cards: you.cards.length })) showCutin('リーチ!');
    }
    knownReach = reachNow;
    fxShown = state.shown;
  }

  // リーチの人と待ち番号
  renderWaiting(dom.waitingList, dom.waitingNote, state.waiting);
  dom.waitingBox.hidden = state.waiting.list.length === 0;

  // ビンゴした人(見せてよい番号までの分)
  const visibleWinners = state.winners.filter((w) => w.at <= state.shown);
  renderWinners(dom.winners, visibleWinners);
  dom.winnersBox.hidden = visibleWinners.length === 0;
  dom.winnersNote.hidden = visibleWinners.length < WINNERS_SHOWN;
}

let celebrateTimer = null;
// big: 「派手」のときの大きい祝い({ rank })。null なら、これまでどおりの祝い。
function celebrate(big = null) {
  clear(dom.celebrate);
  dom.celebrate.classList.toggle('rich', big !== null);
  if (big) dom.celebrate.appendChild(el('span', { class: 'celebrate-rays' }));
  dom.celebrate.appendChild(el('span', { class: 'celebrate-text', text: 'BINGO!' }));
  if (big && big.rank) dom.celebrate.appendChild(el('span', { class: 'celebrate-rank', text: `${big.rank}位!` }));
  const colors = ['B', 'I', 'N', 'G', 'O'];
  for (let i = 0; i < (big ? 70 : 28); i++) {
    const piece = el('i', { class: `confetti col-${colors[i % 5]}` });
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.animationDelay = `${Math.random() * (big ? 1.6 : 0.6)}s`;
    piece.style.animationDuration = `${1.6 + Math.random() * 1.2}s`;
    dom.celebrate.appendChild(piece);
  }
  dom.celebrate.hidden = false;
  if (big && soundOn) drawSound.fanfare();
  clearTimeout(celebrateTimer);
  celebrateTimer = setTimeout(() => { dom.celebrate.hidden = true; }, big ? 4600 : 3200);
}

// 画面を横切る合図(リーチ! など)。押す操作のじゃまはしない。
let cutinTimer = null;
function showCutin(text) {
  dom.cutinText.textContent = text;
  dom.cutin.hidden = true; // 出し直して、動きを最初からやり直す
  void dom.cutin.offsetWidth;
  dom.cutin.hidden = false;
  if (soundOn) drawSound.sting();
  clearTimeout(cutinTimer);
  cutinTimer = setTimeout(() => { dom.cutin.hidden = true; }, 1700);
}

// カードが届いたときの開封。袋が出て、はじけて、カードが飛び出す。押すと閉じる。
let packTimer = null;
function showPack(count) {
  clear(dom.packCards);
  for (let i = 0; i < Math.min(count, 7); i++) dom.packCards.appendChild(el('i', { class: `pack-card pc-${i}` }));
  dom.packText.textContent = `カードが ${count}枚 届きました!`;
  dom.pack.hidden = true;
  void dom.pack.offsetWidth;
  dom.pack.hidden = false;
  if (soundOn) drawSound.pack();
  clearTimeout(packTimer);
  packTimer = setTimeout(() => { dom.pack.hidden = true; }, 3000);
}
dom.pack.addEventListener('click', () => { clearTimeout(packTimer); dom.pack.hidden = true; });

// ---- 操作 ----

// あと何枚まで申請できるか(1人の合計の上限から、持っている分を引く)
function countMax() {
  return Math.max(0, Math.min(LIMITS.COUNT_MAX, LIMITS.PERSON_MAX - state.you.cards.length));
}

function clampCount(value) {
  if (!Number.isFinite(value)) return 1;
  return Math.min(Math.max(1, countMax()), Math.max(1, Math.round(value)));
}

$('count-minus').addEventListener('click', () => { dom.count.value = String(clampCount(Number(dom.count.value) - 1)); });
$('count-plus').addEventListener('click', () => { dom.count.value = String(clampCount(Number(dom.count.value) + 1)); });

dom.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const hasCards = state.you.cards.length > 0;
  const name = hasCards ? state.you.name : normalizeName(dom.name.value);
  if (!name) { toast(ERROR_TEXT.bad_name); dom.name.focus(); return; }
  const count = Number(dom.count.value);
  const most = countMax();
  if (dom.count.value.trim() === '' || !isValidCount(count) || count > most) {
    toast(most < LIMITS.COUNT_MAX ? `あと${most}枚まで申請できます(1人の合計は${LIMITS.PERSON_MAX}枚まで)` : ERROR_TEXT.bad_count);
    dom.count.focus();
    return;
  }
  state.sending = true;
  net.send({ t: 'request', name, count });
  render();
});

dom.cancelBtn.addEventListener('click', () => {
  state.sending = true;
  net.send({ t: 'cancel' });
  render();
});

dom.moreBtn.addEventListener('click', () => { state.moreOpen = true; dom.count.value = '1'; render(); });
dom.moreClose.addEventListener('click', () => { state.moreOpen = false; render(); });
dom.celebrate.addEventListener('click', () => { dom.celebrate.hidden = true; });

dom.copyLink.addEventListener('click', async () => {
  const link = `${location.origin}/#k=${token}`;
  dom.linkText.value = link;
  dom.linkText.hidden = false;
  try {
    await navigator.clipboard.writeText(link);
    toast('コピーしました');
  } catch {
    dom.linkText.focus();
    dom.linkText.select();
    toast('下のリンクを長押ししてコピーしてください');
  }
});

// ---- 開始 ----

function start() {
  token = resolveToken();
  net = connect({
    onOpen: (send) => send({ t: 'hello', token }),
    onMessage,
    onStatus: (online) => { state.online = online; if (!online) state.sending = false; render(); },
  });
}

// ---- カードの見せ方・絞り込み・1 枚を開く ----

dom.viewMini.addEventListener('click', () => { cardView = 'mini'; render(); });
dom.viewBig.addEventListener('click', () => { cardView = 'big'; render(); });
dom.filters.addEventListener('click', (event) => {
  const button = event.target.closest('.filter-btn');
  if (!button) return;
  cardFilter = button.dataset.filter;
  render();
});
dom.minis.addEventListener('click', (event) => {
  const mini = event.target.closest('.mini');
  if (!mini) return;
  openNo = Number(mini.dataset.no);
  render();
  $('card-view-close').focus();
});
function closeCardView() { if (openNo !== null) { openNo = null; render(); } }
$('card-view-close').addEventListener('click', closeCardView);
dom.cardView.addEventListener('click', (event) => { if (event.target === dom.cardView) closeCardView(); }); // 外側を押しても閉じる
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeCardView(); });

// ---- 抽選の音 ----

function soundBlocked() { return soundOn && !drawSound.ready(); }
// 音のスイッチと、「まだ音を出せません」の案内。音を出せるかどうかが変わるたびに呼ばれる。
function renderSound() {
  dom.soundToggle.setAttribute('aria-pressed', String(soundOn));
  dom.soundToggle.textContent = soundOn ? '🔊 音オン' : '🔇 音オフ';
  dom.soundToggle.classList.toggle('off', !soundOn);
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
  renderSound();
});

// ブラウザは、画面を押すなどの操作のあとでないと音を出せない。どこを押しても、音を出せる状態にする。
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(type, () => { if (soundOn) drawSound.unlock(); }, { passive: true, capture: true });
}
// 別の画面(配信など)から戻ってきたときも、止まっていれば起こす
document.addEventListener('visibilitychange', () => { if (soundOn && document.visibilityState === 'visible') drawSound.wake(); });
window.addEventListener('pageshow', () => { if (soundOn) drawSound.wake(); });

// すでに開いているページに引き継ぎリンクを貼り付けたときは、読み込み直して合い札を取り込む。
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#k=')) location.reload(); });

render();
renderSound();
start();
