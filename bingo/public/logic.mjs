// ビンゴの純粋関数。サーバー(Durable Object)・ブラウザ・テストで共用する。
// DOM にも Workers 固有の API にも依存しない。

export const FREE = 0;
export const MAX_NUMBER = 75;
// COUNT_MAX: 1回の申請・許可の枚数。PERSON_MAX: 1人が持てる合計。CARDS_MAX: 部屋全体。PENDING_MAX: 許可待ちの申請の数。
export const LIMITS = Object.freeze({ NAME_MAX: 20, COUNT_MAX: 100, PERSON_MAX: 100, CARDS_MAX: 5000, PENDING_MAX: 1000 });
export const DELAYS = Object.freeze([0, 3, 5, 8, 10, 15, 20, 30]);
// ビンゴの一覧に出すのは先着この枚数まで(長いゲームでは一覧が数千件になるため)
export const WINNERS_SHOWN = 100;
// 「リーチの人」の一覧に出すのは、先頭のこの人数まで
export const WAITING_SHOWN = 50;

const SIZE = 5;
const CENTER = 12;
const PER_COLUMN = 15;

// 縦5・横5・斜め2。添字は行優先(0〜24)。
export const LINES = (() => {
  const lines = [];
  for (let r = 0; r < SIZE; r++) lines.push([0, 1, 2, 3, 4].map((c) => r * SIZE + c));
  for (let c = 0; c < SIZE; c++) lines.push([0, 1, 2, 3, 4].map((r) => r * SIZE + c));
  lines.push([0, 6, 12, 18, 24]);
  lines.push([4, 8, 12, 16, 20]);
  return lines;
})();

// rng() は [0,1) を返す関数。
export function makeCard(rng) {
  const card = new Array(SIZE * SIZE).fill(FREE);
  for (let col = 0; col < SIZE; col++) {
    const pool = [];
    for (let i = 1; i <= PER_COLUMN; i++) pool.push(col * PER_COLUMN + i);
    for (let row = 0; row < SIZE; row++) {
      const pick = pool.splice(Math.floor(rng() * pool.length), 1)[0];
      card[row * SIZE + col] = pick;
    }
  }
  card[CENTER] = FREE;
  return card;
}

// lines: そろった列の数 / reach: あと1個の列の数 / need: 最も近い列の残り個数(ビンゴなら0)
export function analyzeCard(numbers, called) {
  const marked = numbers.map((n) => n === FREE || called.has(n));
  let lines = 0;
  let reach = 0;
  let need = SIZE;
  for (const line of LINES) {
    let missing = 0;
    for (const i of line) if (!marked[i]) missing++;
    if (missing === 0) lines++;
    else if (missing === 1) reach++;
    if (missing < need) need = missing;
  }
  return { marked, lines, reach, need };
}

// あと1つでそろう列の、足りない番号(待ち番号)。小さい順、重複なし。
export function waitingNumbers(numbers, called) {
  const marked = numbers.map((n) => n === FREE || called.has(n));
  const waits = new Set();
  for (const line of LINES) {
    let missing = -1;
    let count = 0;
    for (const i of line) if (!marked[i]) { missing = i; count++; }
    if (count === 1) waits.add(numbers[missing]);
  }
  return [...waits].sort((a, b) => a - b);
}

// ---- 番号が出る前の演出の強さ ----
// 0: ふつう / 1: 金 / 2: 虹。強い演出ほどビンゴが出やすいが、確定ではない(予告なしのビンゴも、何も起きない金・虹もある)。
// - 上位(TOP_RANKS 位以内)がまだ空いている間のビンゴがいちばん強い
// - ビンゴが QUIET_AFTER 枚出たあとは、ふつうに戻す(人数が多いと毎回ビンゴが出るので、毎回光ると意味が無くなる)
// - はずれ(何も起きない金・虹)は、リーチの人がいるとき = ビンゴがありえたときだけ
export const FX_MODES = Object.freeze(['rich', 'plain']); // 部屋全体の設定: 派手 / これまでどおり
const TOP_RANKS = 3;
const QUIET_AFTER = 10;
export function drawTier({ bingo, winnersBefore, waiting }, rng) {
  if (winnersBefore >= QUIET_AFTER) return 0;
  const top = winnersBefore < TOP_RANKS;
  const r = rng();
  if (bingo) {
    if (top) return r < 0.7 ? 2 : r < 0.95 ? 1 : 0;
    return r < 0.5 ? 1 : 0;
  }
  if (!waiting) return 0;
  if (top) return r < 0.04 ? 2 : r < 0.16 ? 1 : 0;
  return r < 0.08 ? 1 : 0;
}

// ---- カードをたくさん持つ人に、演出を出しすぎない ----
// 100 枚持っていると、中盤からは番号のたびにどれかがリーチになり、後半は番号のたびにどれかがビンゴする。
export const FEW_CARDS = 10; // これ以下なら「少ない」(リスナー画面が、大きい表示で始める枚数と同じ)

// リーチの合図を出すか。fresh: 新しくリーチになったカードがある / hadReach: その前からリーチのカードがあった / cards: 持っている枚数
export function showReachBanner({ fresh, hadReach, cards }) {
  return !!fresh && (!hadReach || cards <= FEW_CARDS);
}

// ビンゴを大きく祝うか(それ以外は、短い祝い)。first: 自分の最初のビンゴ / rank: 順位(分からなければ null)/ cards: 持っている枚数
export function bigCelebration({ first, rank, cards }) {
  return !!first || (rank !== null && rank !== undefined && rank <= 3) || cards <= FEW_CARDS;
}

// カード 1 枚の状態(絞り込み・色分け用)。a は analyzeCard の結果。
export function cardState(a) {
  if (a.lines > 0) return 'bingo';
  if (a.need === 1) return 'reach';
  if (a.need === 2) return 'near';
  return 'other';
}

// 自分のカード全体の状況(複数枚を持つ人が、ひと目で分かるように)。cards は { no, numbers }[]。
// - bingo / reach / near: ビンゴ・リーチ・あと2つ のカードの枚数
// - waits: 出ればビンゴになる番号と、それを待っているカードの枚数(多い順 → 小さい番号順)。ビンゴ済みのカードは数えない
// - hits: latest(いまの番号)が入っているカードの枚数
export function summarizeCards(cards, called, latest = null) {
  const out = { total: 0, bingo: 0, reach: 0, near: 0, waits: [], hits: 0 };
  if (!Array.isArray(cards)) return out;
  const counts = new Map();
  for (const card of cards) {
    out.total++;
    const state = cardState(analyzeCard(card.numbers, called));
    if (state === 'bingo') out.bingo++;
    else if (state === 'near') out.near++;
    else if (state === 'reach') {
      out.reach++;
      for (const n of waitingNumbers(card.numbers, called)) counts.set(n, (counts.get(n) || 0) + 1);
    }
    if (latest !== null && card.numbers.includes(latest)) out.hits++;
  }
  out.waits = [...counts].map(([n, count]) => ({ n, count })).sort((x, y) => (y.count - x.count) || (x.n - y.n));
  return out;
}

export function pickUncalled(called, rng) {
  const rest = [];
  for (let n = 1; n <= MAX_NUMBER; n++) if (!called.has(n)) rest.push(n);
  if (rest.length === 0) return null;
  return rest[Math.floor(rng() * rest.length)];
}

// 制御文字と、表示の向きを変える制御文字を除く。
const STRIP = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

export function normalizeName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(STRIP, '').trim();
  const length = Array.from(name).length;
  if (length < 1 || length > LIMITS.NAME_MAX) return null;
  return name;
}

export function isValidCount(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= LIMITS.COUNT_MAX;
}

export function isValidToken(v) {
  return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
}

// rows: { id, name, no, at }。at(何個目の番号で達成したか)、id の順。同じ at は同順位(1,1,3)。
export function rankWinners(rows) {
  const sorted = [...rows].sort((a, b) => a.at - b.at || a.id - b.id);
  const out = [];
  let rank = 0;
  let prevAt = null;
  sorted.forEach((row, index) => {
    if (row.at !== prevAt) { rank = index + 1; prevAt = row.at; }
    out.push({ rank, name: row.name, no: row.no, at: row.at });
  });
  return out;
}

// テスト用の固定乱数(mulberry32)。
export function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function cryptoRng() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4294967296;
}
