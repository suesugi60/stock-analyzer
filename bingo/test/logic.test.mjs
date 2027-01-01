// 純粋関数のテスト。node --test test/logic.test.mjs で実行。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FREE, LINES, makeCard, analyzeCard, pickUncalled, normalizeName,
  isValidCount, isValidToken, rankWinners, seededRng, cryptoRng, LIMITS, DELAYS, MAX_NUMBER, WINNERS_SHOWN,
  WAITING_SHOWN, waitingNumbers, summarizeCards, cardState, drawTier, showReachBanner, bigCelebration,
} from '../public/logic.mjs';

test('定数: 上限と遅れの選択肢', () => {
  assert.equal(MAX_NUMBER, 75);
  assert.deepEqual(LIMITS, { NAME_MAX: 20, COUNT_MAX: 100, PERSON_MAX: 100, CARDS_MAX: 5000, PENDING_MAX: 1000 });
  assert.deepEqual(DELAYS, [0, 3, 5, 8, 10, 15, 20, 30]);
  assert.equal(WINNERS_SHOWN, 100);
});

test('makeCard: 25マス・中央FREE・列ごとの範囲・重複なし', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const c = makeCard(seededRng(seed));
    assert.equal(c.length, 25);
    assert.equal(c[12], FREE);
    for (let i = 0; i < 25; i++) {
      if (i === 12) continue;
      const col = i % 5;
      assert.ok(c[i] >= col * 15 + 1 && c[i] <= col * 15 + 15, `seed ${seed} index ${i}`);
    }
    assert.equal(new Set(c).size, 25);
  }
});

test('makeCard: 乱数が違えばカードも違う', () => {
  assert.notDeepEqual(makeCard(seededRng(1)), makeCard(seededRng(2)));
});

test('makeCard: 暗号用の乱数でも正しいカードになる', () => {
  const c = makeCard(cryptoRng);
  assert.equal(c.length, 25);
  assert.equal(c[12], FREE);
  assert.equal(new Set(c).size, 25);
});

test('LINES: 縦5・横5・斜め2の12本', () => {
  assert.equal(LINES.length, 12);
  for (const l of LINES) assert.equal(l.length, 5);
  assert.ok(LINES.some((l) => l.join() === '0,1,2,3,4'));
  assert.ok(LINES.some((l) => l.join() === '0,5,10,15,20'));
  assert.ok(LINES.some((l) => l.join() === '0,6,12,18,24'));
  assert.ok(LINES.some((l) => l.join() === '4,8,12,16,20'));
});

test('analyzeCard: 何も出ていなければ FREE だけ開いている', () => {
  const a = analyzeCard(makeCard(seededRng(3)), new Set());
  assert.equal(a.marked.filter(Boolean).length, 1);
  assert.equal(a.marked[12], true);
  assert.deepEqual([a.lines, a.reach, a.need], [0, 0, 4]);
});

test('analyzeCard: 12本それぞれがそろう', () => {
  const c = makeCard(seededRng(4));
  for (const line of LINES) {
    const called = new Set(line.map((i) => c[i]).filter((n) => n !== FREE));
    assert.ok(analyzeCard(c, called).lines >= 1);
    assert.equal(analyzeCard(c, called).need, 0);
  }
});

test('analyzeCard: あと1個でリーチ', () => {
  const c = makeCard(seededRng(5));
  const a = analyzeCard(c, new Set([c[0], c[1], c[2], c[3]])); // 1行目を4つ
  assert.deepEqual([a.lines, a.reach, a.need], [0, 1, 1]);
});

test('analyzeCard: カードにない番号は無視する', () => {
  const c = makeCard(seededRng(6));
  const missing = [];
  for (let n = 1; n <= 75; n++) if (!c.includes(n)) missing.push(n);
  const a = analyzeCard(c, new Set(missing));
  assert.equal(a.marked.filter(Boolean).length, 1);
});

test('pickUncalled: 出ていない番号だけ、全部出たら null', () => {
  const called = new Set();
  for (let i = 0; i < 75; i++) {
    const n = pickUncalled(called, seededRng(i + 1));
    assert.ok(Number.isInteger(n) && n >= 1 && n <= 75);
    assert.ok(!called.has(n));
    called.add(n);
  }
  assert.equal(called.size, 75);
  assert.equal(pickUncalled(called, seededRng(1)), null);
});

test('normalizeName', () => {
  assert.equal(normalizeName('  たろう  '), 'たろう');
  assert.equal(normalizeName('a\u0000b\u202Ec'), 'abc');
  assert.equal(normalizeName('   '), null);
  assert.equal(normalizeName(''), null);
  assert.equal(normalizeName('あ'.repeat(20)), 'あ'.repeat(20));
  assert.equal(normalizeName('あ'.repeat(21)), null);
  assert.equal(normalizeName('😀'.repeat(20)), '😀'.repeat(20));
  assert.equal(normalizeName(123), null);
  assert.equal(normalizeName(null), null);
});

test('isValidCount / isValidToken', () => {
  for (const ok of [1, 50, 100]) assert.equal(isValidCount(ok), true);
  for (const ng of [0, 101, 2.5, -1, 1e9, '3', null, NaN]) assert.equal(isValidCount(ng), false);
  assert.equal(isValidToken('a'.repeat(64)), true);
  assert.equal(isValidToken('0123456789abcdef'.repeat(4)), true);
  for (const ng of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64), 1, null]) assert.equal(isValidToken(ng), false);
});

test('rankWinners: at・id 順、同時は同順位(1,1,3)', () => {
  const w = rankWinners([
    { id: 9, name: 'c', no: 1, at: 12 }, { id: 2, name: 'a', no: 1, at: 11 }, { id: 5, name: 'b', no: 2, at: 11 },
  ]);
  assert.deepEqual(w, [
    { rank: 1, name: 'a', no: 1, at: 11 }, { rank: 1, name: 'b', no: 2, at: 11 }, { rank: 3, name: 'c', no: 1, at: 12 },
  ]);
  assert.deepEqual(rankWinners([]), []);
});

test('waitingNumbers: あと1つの列の、足りない番号', () => {
  assert.equal(WAITING_SHOWN, 50);
  const c = makeCard(seededRng(7));
  assert.deepEqual(waitingNumbers(c, new Set()), []);
  // 1行目を4つ → 5つ目が待ち
  assert.deepEqual(waitingNumbers(c, new Set([c[0], c[1], c[2], c[3]])), [c[4]]);
  // 3つではまだ待ちにならない
  assert.deepEqual(waitingNumbers(c, new Set([c[0], c[1], c[2]])), []);
  // FREE を含む列(中央の行)は、3つで待ちになる
  assert.deepEqual(waitingNumbers(c, new Set([c[10], c[11], c[13]])), [c[14]]);
  // 2つの列が同時に待ち → 小さい順
  const two = waitingNumbers(c, new Set([c[0], c[1], c[2], c[3], c[5], c[10], c[15]]));
  assert.deepEqual(two, [c[4], c[20]].sort((a, b) => a - b));
  // 同じ番号を2つの列が待っていても、1回だけ
  const cross = waitingNumbers(c, new Set([c[1], c[2], c[3], c[4], c[5], c[10], c[15], c[20]]));
  assert.deepEqual(cross, [c[0]]);
});

// ---- 自分のカード全体の状況(複数枚を持つ人向け) ----

// 行優先の 25 個。中央(12 番目)は FREE = 0。
const CARD_A = [1, 16, 31, 46, 61, 2, 17, 32, 47, 62, 3, 18, 0, 48, 63, 4, 19, 33, 49, 64, 5, 20, 34, 50, 65];
const CARD_B = [6, 21, 36, 51, 66, 7, 22, 37, 52, 67, 8, 23, 0, 53, 68, 9, 24, 38, 54, 69, 10, 25, 39, 55, 70];
const CARD_C = [1, 26, 41, 56, 71, 11, 27, 42, 57, 72, 12, 28, 0, 58, 73, 13, 29, 43, 59, 74, 14, 30, 44, 60, 75];
const CARD_D = [15, 30, 45, 60, 61, 14, 29, 44, 59, 74, 13, 28, 0, 58, 73, 12, 27, 43, 57, 72, 11, 26, 42, 56, 71];
const mine = (...list) => list.map((numbers, i) => ({ no: i + 1, numbers }));

test('summarizeCards: リーチの枚数、出ればビンゴになる番号、いまの番号が入った枚数', () => {
  const s = summarizeCards(mine(CARD_A, CARD_B, CARD_C), new Set([1, 16, 31, 46]), 1);
  assert.deepEqual(s, { total: 3, bingo: 0, reach: 1, near: 0, waits: [{ n: 61, count: 1 }], hits: 2 });
});

test('summarizeCards: ビンゴしたカードの待ち番号は数えない。あと2つの枚数', () => {
  const called = new Set([1, 16, 31, 46, 61, 11, 27, 42]);
  const s = summarizeCards(mine(CARD_A, CARD_B, CARD_C), called, 61);
  assert.equal(s.bingo, 1);
  assert.equal(s.reach, 0);
  assert.equal(s.near, 1);   // C の 2 行目が「あと2つ」
  assert.deepEqual(s.waits, []);
  assert.equal(s.hits, 1);   // 61 は A だけ
});

test('summarizeCards: 同じ番号を待つカードが多い順、同じなら小さい番号から', () => {
  const called = new Set([1, 16, 31, 46, 15, 30, 45, 60, 7, 22, 37, 52]);
  const s = summarizeCards(mine(CARD_A, CARD_B, CARD_D), called, null);
  assert.equal(s.reach, 3);
  assert.deepEqual(s.waits, [{ n: 61, count: 2 }, { n: 67, count: 1 }]);
  assert.equal(s.hits, 0);
});

test('summarizeCards: カードが無い・壊れた入力でも落ちない', () => {
  assert.deepEqual(summarizeCards([], new Set(), 5), { total: 0, bingo: 0, reach: 0, near: 0, waits: [], hits: 0 });
  assert.deepEqual(summarizeCards(null, new Set(), null), { total: 0, bingo: 0, reach: 0, near: 0, waits: [], hits: 0 });
});

test('cardState: 絞り込みに使う、カード 1 枚の状態', () => {
  assert.equal(cardState(analyzeCard(CARD_A, new Set([1, 16, 31, 46, 61]))), 'bingo');
  assert.equal(cardState(analyzeCard(CARD_A, new Set([1, 16, 31, 46]))), 'reach');
  assert.equal(cardState(analyzeCard(CARD_C, new Set([11, 27, 42]))), 'near');
  assert.equal(cardState(analyzeCard(CARD_B, new Set())), 'other');
});

// ---- 番号が出る前の演出の強さ(0: ふつう / 1: 金 / 2: 虹) ----

test('drawTier: 上位が決まるビンゴほど強い。予告なしのビンゴも、はずれ(何も起きない金・虹)もある', () => {
  const at = (r) => () => r;
  // ビンゴが出て、まだ上位(3 位以内)が空いている
  assert.equal(drawTier({ bingo: true, winnersBefore: 0, waiting: true }, at(0)), 2);
  assert.equal(drawTier({ bingo: true, winnersBefore: 2, waiting: true }, at(0.69)), 2);
  assert.equal(drawTier({ bingo: true, winnersBefore: 0, waiting: true }, at(0.7)), 1);
  assert.equal(drawTier({ bingo: true, winnersBefore: 0, waiting: true }, at(0.96)), 0);
  // 上位が決まったあとのビンゴは控えめ
  assert.equal(drawTier({ bingo: true, winnersBefore: 3, waiting: true }, at(0)), 1);
  assert.equal(drawTier({ bingo: true, winnersBefore: 3, waiting: true }, at(0.5)), 0);
  // ビンゴがたくさん出たあとは、ふつうに戻す(毎回光ると意味が無くなる)
  assert.equal(drawTier({ bingo: true, winnersBefore: 10, waiting: true }, at(0)), 0);
  assert.equal(drawTier({ bingo: false, winnersBefore: 10, waiting: true }, at(0)), 0);
  // はずれ: リーチの人がいるとき(=ビンゴがありえたとき)だけ
  assert.equal(drawTier({ bingo: false, winnersBefore: 0, waiting: true }, at(0)), 2);
  assert.equal(drawTier({ bingo: false, winnersBefore: 0, waiting: true }, at(0.04)), 1);
  assert.equal(drawTier({ bingo: false, winnersBefore: 0, waiting: true }, at(0.16)), 0);
  assert.equal(drawTier({ bingo: false, winnersBefore: 3, waiting: true }, at(0)), 1);
  assert.equal(drawTier({ bingo: false, winnersBefore: 3, waiting: true }, at(0.08)), 0);
  assert.equal(drawTier({ bingo: false, winnersBefore: 0, waiting: false }, at(0)), 0);
});

test('drawTier: 虹が出たら、たいていビンゴが出る(確定ではない)', () => {
  const rng = seededRng(7);
  let rainbow = 0;
  let rainbowHit = 0;
  for (let i = 0; i < 20000; i++) {
    const bingo = rng() < 0.15; // リーチの人がいる場面の 15% でビンゴが出るとして
    if (drawTier({ bingo, winnersBefore: 0, waiting: true }, rng) === 2) { rainbow++; if (bingo) rainbowHit++; }
  }
  const rate = rainbowHit / rainbow;
  assert.ok(rate > 0.6 && rate < 0.9, `虹のあとにビンゴが出る割合 ${rate.toFixed(2)}`);
});

// ---- カードをたくさん持つ人に、演出を出しすぎない ----

test('showReachBanner: リーチの合図は、最初のリーチでは必ず。そのあとは、カードが少ない人だけ', () => {
  assert.equal(showReachBanner({ fresh: true, hadReach: false, cards: 100 }), true);  // 最初のリーチ
  assert.equal(showReachBanner({ fresh: true, hadReach: true, cards: 100 }), false);  // 100 枚だと、ほぼ毎回だれかがリーチになる
  assert.equal(showReachBanner({ fresh: true, hadReach: true, cards: 11 }), false);
  assert.equal(showReachBanner({ fresh: true, hadReach: true, cards: 10 }), true);
  assert.equal(showReachBanner({ fresh: true, hadReach: true, cards: 1 }), true);
  assert.equal(showReachBanner({ fresh: false, hadReach: false, cards: 1 }), false);   // 新しいリーチが無ければ出さない
});

test('bigCelebration: 大きい祝いは、自分の最初のビンゴ・3 位以内・カードが少ない人。それ以外は短い祝い', () => {
  assert.equal(bigCelebration({ first: true, rank: 40, cards: 100 }), true);
  assert.equal(bigCelebration({ first: false, rank: 3, cards: 100 }), true);
  assert.equal(bigCelebration({ first: false, rank: 4, cards: 100 }), false);  // 後半は番号のたびにビンゴするので、毎回は長く祝わない
  assert.equal(bigCelebration({ first: false, rank: null, cards: 100 }), false);
  assert.equal(bigCelebration({ first: false, rank: 40, cards: 10 }), true);
  assert.equal(bigCelebration({ first: false, rank: null, cards: 11 }), false);
});
