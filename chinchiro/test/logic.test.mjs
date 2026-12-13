import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLogic, seeded } from './helpers.mjs';

const L = loadLogic();
const pick = (h) => h && { type: h.type, value: h.value, mult: h.mult, lose: h.lose, label: h.label };

test('役判定: 全パターン', () => {
  assert.deepEqual(pick(L.evaluate([1, 1, 1])), { type: 'pinzoro', value: 1, mult: 5, lose: false, label: 'ピンゾロ' });
  assert.deepEqual(pick(L.evaluate([5, 5, 5])), { type: 'zoro', value: 5, mult: 3, lose: false, label: '5ゾロ' });
  assert.deepEqual(pick(L.evaluate([6, 4, 5])), { type: 'shigoro', value: 0, mult: 2, lose: false, label: 'シゴロ' });
  assert.deepEqual(pick(L.evaluate([3, 1, 2])), { type: 'hifumi', value: 0, mult: 1, lose: true, label: 'ヒフミ' });
  assert.deepEqual(pick(L.evaluate([2, 6, 2])), { type: 'me', value: 6, mult: 1, lose: false, label: '6の目' });
  assert.deepEqual(pick(L.evaluate([4, 4, 1])), { type: 'me', value: 1, mult: 1, lose: false, label: '1の目' });
  assert.equal(L.evaluate([1, 3, 5]), null);
  assert.equal(L.evaluate([2, 4, 6]), null);
  assert.throws(() => L.evaluate([0, 1, 2]));
  assert.throws(() => L.evaluate([1, 2]));
  assert.throws(() => L.evaluate(null));
});

test('役の強さ: ピンゾロ > 6ゾロ > 2ゾロ > シゴロ > 6の目 > 1の目 > 目なし > ションベン > ヒフミ', () => {
  const r = (d) => L.evaluate(d).rank;
  assert.ok(r([1, 1, 1]) > r([6, 6, 6]));
  assert.ok(r([6, 6, 6]) > r([2, 2, 2]));
  assert.ok(r([2, 2, 2]) > r([4, 5, 6]));
  assert.ok(r([4, 5, 6]) > r([3, 3, 6]));
  assert.ok(r([3, 3, 6]) > r([3, 3, 1]));
  assert.ok(r([3, 3, 1]) > L.NONE.rank);
  assert.ok(L.NONE.rank > L.SHONBEN.rank);
  assert.ok(L.SHONBEN.rank > r([1, 2, 3]));
  assert.equal(L.NONE.lose, false, '目なしは負け確定ではなく最弱の役');
  assert.equal(L.SHONBEN.lose, true);
  assert.equal(L.NONE.label, '目なし');
  assert.equal(L.SHONBEN.label, 'ションベン');
});

test('judge: 同じ役は引き分け、親の負け役は子の不戦勝、倍率は勝者の倍率と敗者の罰倍率の大きい方', () => {
  const H = (d) => L.evaluate(d);
  assert.deepEqual(L.judge(H([3, 3, 3]), L.NONE), { winner: 'parent', mult: 3 });
  assert.deepEqual(L.judge(H([5, 5, 2]), H([1, 2, 3])), { winner: 'parent', mult: 2 });
  assert.deepEqual(L.judge(H([3, 3, 2]), H([1, 1, 1])), { winner: 'child', mult: 5 });
  assert.deepEqual(L.judge(H([1, 2, 3]), null), { winner: 'child', mult: 2 });
  assert.deepEqual(L.judge(L.SHONBEN, null), { winner: 'child', mult: 1 });
  assert.throws(() => L.judge(L.NONE, null), /子の役/); // 親が目なしでも子は振る
  assert.deepEqual(L.judge(L.NONE, L.NONE), { winner: 'draw', mult: 0 });
  assert.deepEqual(L.judge(L.NONE, H([2, 2, 1])), { winner: 'child', mult: 1 });
  assert.deepEqual(L.judge(L.NONE, H([1, 2, 3])), { winner: 'parent', mult: 2 });
  assert.deepEqual(L.judge(H([2, 2, 5]), H([5, 4, 4])), { winner: 'draw', mult: 0 });
  assert.deepEqual(L.judge(H([4, 5, 6]), H([6, 5, 4])), { winner: 'draw', mult: 0 });
  assert.deepEqual(L.judge(H([2, 2, 5]), H([2, 2, 6])), { winner: 'child', mult: 1 });
  assert.deepEqual(L.judge(H([6, 6, 6]), H([4, 5, 6])), { winner: 'parent', mult: 3 });
  assert.deepEqual(L.judge(H([2, 2, 5]), L.SHONBEN), { winner: 'parent', mult: 1 });
  assert.equal(L.penaltyMult(H([1, 2, 3])), 2);
  assert.equal(L.penaltyMult(L.NONE), 1);
  assert.equal(L.penaltyMult(H([2, 2, 5])), 1);
});

test('resultDeltas: 点数は単位×倍率を移し、飲みは倍率ぶんの個数', () => {
  const both = { mode: 'both', unit: 10, drinkUnit: 'sip' };
  assert.deepEqual(L.resultDeltas({ winner: 'child', mult: 3 }, both), {
    parent: { points: -30, drinks: 3, wins: 0, losses: 1 },
    child: { points: 30, drinks: 0, wins: 1, losses: 0 },
  });
  assert.deepEqual(L.resultDeltas({ winner: 'parent', mult: 5 }, { mode: 'points', unit: 20, drinkUnit: 'sip' }), {
    parent: { points: 100, drinks: 0, wins: 1, losses: 0 },
    child: { points: -100, drinks: 0, wins: 0, losses: 1 },
  });
  assert.deepEqual(L.resultDeltas({ winner: 'parent', mult: 2 }, { mode: 'drink', unit: 10, drinkUnit: 'glass' }), {
    parent: { points: 0, drinks: 0, wins: 1, losses: 0 },
    child: { points: 0, drinks: 2, wins: 0, losses: 1 },
  });
  assert.deepEqual(L.resultDeltas({ winner: 'draw', mult: 0 }, both), {
    parent: { points: 0, drinks: 0, wins: 0, losses: 0 },
    child: { points: 0, drinks: 0, wins: 0, losses: 0 },
  });
  assert.deepEqual(L.DRINK_UNITS, { sip: { label: '1口' }, half: { label: '半分' }, glass: { label: '1杯' } });
  assert.deepEqual(L.POINT_UNITS, [10, 20, 50]);
});

test('rollDice: 1〜6 が3つ、seed は整数、ションベンは rng<0.03 のとき', () => {
  for (let s = 1; s <= 50; s++) {
    const r = L.rollDice(seeded(s));
    assert.equal(r.dice.length, 3);
    for (const d of r.dice) assert.ok(Number.isInteger(d) && d >= 1 && d <= 6);
    assert.ok(Number.isInteger(r.seed) && r.seed >= 0);
    assert.equal(typeof r.shonben, 'boolean');
  }
  assert.deepEqual(L.rollDice(seeded(3)), L.rollDice(seeded(3)), '同じ乱数なら同じ結果');
  const low = [0.01, 0.5, 0.5, 0.5, 0.5]; // 最初の rng がションベン判定
  assert.equal(L.rollDice(() => low.shift()).shonben, true);
  const hi = [0.5, 0.5, 0.5, 0.5, 0.5];
  assert.equal(L.rollDice(() => hi.shift()).shonben, false);
});

// ---------- 対戦の状態遷移 ----------
const SETTINGS = { mode: 'both', unit: 10, drinkUnit: 'sip' };
const roll = (dice, shonben = false) => ({ dice, seed: 1, shonben });

test('createState: ロビー、持ち点100、seq 0', () => {
  assert.deepEqual(L.createState(), {
    seq: 0, phase: 'lobby', match: null, result: null, host: { points: 100, wins: 0, losses: 0, drinks: 0 }, lastThrow: null, log: [],
  });
});

test('startMatch → 親の番', () => {
  const s = L.startMatch(L.createState(), 'kid1');
  assert.equal(s.phase, 'parent');
  assert.deepEqual(s.match, { uids: ['kid1'], turn: 0, round: 1, parent: { throws: [], hand: null, done: false }, kids: { kid1: { throws: [], hand: null, done: false } } });
  assert.equal(L.canThrow(s, 'parent'), true);
  assert.equal(L.canThrow(s, 'child'), false);
});

test('目なし: 3投で役なしなら「目なし」= いちばん弱い役。相手が役を作れば負け、相手も目なしなら引き分け', () => {
  assert.equal(L.MAX_THROWS, 3);
  assert.equal(L.NONE.lose, false);
  let s = L.startMatch(L.createState(), 'kid1');
  for (const d of [[1, 3, 5], [2, 4, 6], [1, 4, 6]]) s = L.applyThrow(s, 'parent', roll(d), SETTINGS).state;
  assert.equal(s.phase, 'child', '親が目なしでも子は振る');
  assert.equal(s.match.parent.hand.type, 'none');
  assert.equal(L.canThrow(s, 'child'), true);
  // 子が 1の目 でも目なしには勝つ(倍率は子の役の 1)
  let r = L.applyThrow(s, 'child', roll([2, 2, 1]), SETTINGS);
  assert.equal(r.result.winner, 'child'); assert.equal(r.result.mult, 1);
  assert.equal(r.result.deltas.child.points, 10);
  // 子も目なしなら引き分け → もう一度
  let d = s;
  for (const dice of [[1, 3, 5], [2, 4, 6], [2, 3, 5]]) d = L.applyThrow(d, 'child', roll(dice), SETTINGS).state;
  assert.equal(d.phase, 'parent'); assert.equal(d.match.round, 2); assert.deepEqual(d.log, []);
  // 子が目なしで親に役があれば親の勝ち。親が目なしで子がヒフミなら親の勝ち(×2)
  let p = L.startMatch(L.createState(), 'kid1');
  p = L.applyThrow(p, 'parent', roll([4, 4, 6]), SETTINGS).state;
  for (const dice of [[1, 3, 5], [2, 4, 6], [2, 3, 5]]) p = L.applyThrow(p, 'child', roll(dice), SETTINGS).state;
  assert.equal(p.phase, 'result'); assert.equal(p.result.winner, 'parent'); assert.equal(p.result.mult, 1);
  let h = L.startMatch(L.createState(), 'kid1');
  for (const dice of [[1, 3, 5], [2, 4, 6], [2, 3, 5]]) h = L.applyThrow(h, 'parent', roll(dice), SETTINGS).state;
  r = L.applyThrow(h, 'child', roll([1, 2, 3]), SETTINGS);
  assert.equal(r.result.winner, 'parent'); assert.equal(r.result.mult, 2);
});

test('親が1投目で役 → 子の番。親が2投役なしなら手番が続き、3投目で目なし', () => {
  let s = L.startMatch(L.createState(), 'kid1');
  let r = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS);
  assert.equal(r.state.phase, 'child');
  assert.equal(r.result, null);
  assert.equal(r.state.match.parent.hand.label, '5の目');
  assert.equal(r.state.match.parent.done, true);
  assert.equal(L.canThrow(r.state, 'child'), true);
  assert.equal(L.canThrow(r.state, 'parent'), false);

  s = L.startMatch(L.createState(), 'kid1');
  s = L.applyThrow(s, 'parent', roll([1, 3, 5]), SETTINGS).state;
  assert.equal(s.phase, 'parent');
  assert.equal(s.match.parent.throws.length, 1);
  assert.equal(s.match.parent.hand, null);
  s = L.applyThrow(s, 'parent', roll([2, 4, 6]), SETTINGS).state;
  r = L.applyThrow(s, 'parent', roll([1, 4, 6]), SETTINGS);
  assert.equal(r.state.phase, 'child');
  assert.equal(r.state.match.parent.hand.type, 'none');
  assert.equal(r.result, null);
});

test('親ヒフミは1投で終了して子の不戦勝、倍率2。ションベンも1投で終了', () => {
  const s = L.startMatch(L.createState(), 'kid1');
  const r = L.applyThrow(s, 'parent', roll([3, 2, 1]), SETTINGS);
  assert.equal(r.state.phase, 'result');
  assert.deepEqual([r.result.winner, r.result.mult], ['child', 2]);
  const r2 = L.applyThrow(s, 'parent', roll([3, 2, 5], true), SETTINGS);
  assert.equal(r2.state.match.parent.hand.type, 'shonben');
  assert.deepEqual([r2.result.winner, r2.result.mult], ['child', 1]);
});

test('子が役を作ると判定。引き分けなら round+1 で親の番に戻り throws が空', () => {
  let s = L.startMatch(L.createState(), 'kid1');
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS).state;
  let r = L.applyThrow(s, 'child', roll([1, 3, 6]), SETTINGS);
  assert.equal(r.state.phase, 'child');
  assert.equal(r.state.match.kids.kid1.throws.length, 1);
  r = L.applyThrow(r.state, 'child', roll([4, 4, 5]), SETTINGS); // 5の目 = 親と同じ → 引き分け
  assert.equal(r.result, null);
  assert.equal(r.state.phase, 'parent');
  assert.equal(r.state.match.round, 2);
  assert.deepEqual(r.state.match.parent, { throws: [], hand: null, done: false });
  assert.deepEqual(r.state.match.kids.kid1, { throws: [], hand: null, done: false });
  assert.equal(r.state.lastThrow.throw.hand.label, '5の目');
});

test('結果で host の points/wins/losses/drinks が動く(both/unit 10/sip)', () => {
  let s = L.startMatch(L.createState(), 'kid1');
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS).state;
  const r = L.applyThrow(s, 'child', roll([6, 6, 6]), SETTINGS); // 子 6ゾロ(3倍)
  assert.equal(r.state.phase, 'result');
  assert.deepEqual([r.result.winner, r.result.mult], ['child', 3]);
  assert.deepEqual(r.result.deltas.parent, { points: -30, drinks: 3, wins: 0, losses: 1 });
  assert.deepEqual(r.result.deltas.child, { points: 30, drinks: 0, wins: 1, losses: 0 });
  assert.deepEqual(r.state.host, { points: 70, wins: 0, losses: 1, drinks: 3 });
  assert.deepEqual(r.state.result, r.result);
  assert.equal(r.result.parentHand.label, '5の目');
  assert.equal(r.result.childHand.label, '6ゾロ');
});

test('canThrow: result では誰も振れず、手番でない側の applyThrow は例外', () => {
  let s = L.startMatch(L.createState(), 'kid1');
  assert.throws(() => L.applyThrow(s, 'child', roll([2, 2, 5]), SETTINGS));
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS).state;
  assert.throws(() => L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS));
  const done = L.applyThrow(s, 'child', roll([3, 3, 1]), SETTINGS).state;
  assert.equal(L.canThrow(done, 'parent'), false);
  assert.equal(L.canThrow(done, 'child'), false);
  assert.equal(L.canThrow(L.createState(), 'parent'), false);
});

test('applyThrow は元の state を変えず、seq が1ずつ増え、lastThrow に by/seq/throw が入る', () => {
  const s0 = L.startMatch(L.createState(), 'kid1');
  const snapshot = JSON.stringify(s0);
  const r = L.applyThrow(s0, 'parent', roll([2, 2, 5]), SETTINGS);
  assert.equal(JSON.stringify(s0), snapshot);
  assert.equal(r.state.seq, s0.seq + 1);
  assert.equal(r.state.lastThrow.by, 'parent');
  assert.equal(r.state.lastThrow.seq, r.state.seq);
  assert.deepEqual(r.state.lastThrow.throw.dice, [2, 2, 5]);
  assert.equal(typeof r.state.lastThrow.throw.at, 'number');
  assert.equal(L.startMatch(L.createState(), 'k').seq, 1);
});

test('nextMatch で lobby に戻り match/result が null、host の成績は残る', () => {
  let s = L.startMatch(L.createState(), 'kid1');
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS).state;
  s = L.applyThrow(s, 'child', roll([6, 6, 6]), SETTINGS).state;
  const n = L.nextMatch(s);
  assert.equal(n.phase, 'lobby');
  assert.equal(n.match, null);
  assert.equal(n.result, null);
  assert.deepEqual(n.host, { points: 70, wins: 0, losses: 1, drinks: 3 });
  assert.equal(n.seq, s.seq + 1);
});

test('normalizeState: 同期で消えた空配列や null を補い、その状態でも進行できる', () => {
  const s = L.startMatch(L.createState(), 'k');
  // Firebase は空配列と null を保存しないので、それを模す
  const stripped = JSON.parse(JSON.stringify(s), (k, v) => (v === null || (Array.isArray(v) && v.length === 0) ? undefined : v));
  assert.equal(stripped.match.parent.throws, undefined);
  assert.equal(stripped.result, undefined);
  assert.deepEqual(L.normalizeState(stripped), s);
  assert.equal(L.canThrow(stripped, 'parent'), true);
  const r = L.applyThrow(stripped, 'parent', roll([2, 2, 5]), SETTINGS);
  assert.equal(r.state.phase, 'child');
  assert.deepEqual(L.normalizeState(undefined), L.createState());
  assert.deepEqual(L.nextMatch(stripped).phase, 'lobby');
});

test('startMatch: 対戦中(parent/child)には始められず、lobby と result からだけ始められる', () => {
  let s = L.startMatch(L.createState(), 'k1');
  assert.throws(() => L.startMatch(s, 'k2'), /対戦中/);
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS).state;
  assert.throws(() => L.startMatch(s, 'k2'), /対戦中/);
  s = L.applyThrow(s, 'child', roll([6, 6, 6]), SETTINGS).state;
  assert.equal(s.phase, 'result');
  assert.equal(L.startMatch(s, 'k1').phase, 'parent', 'result からは同じ人ともう一回できる');
});

test('持ち点: startPoints は 1〜99999 の整数だけ採用、それ以外は 100', () => {
  assert.equal(L.startPoints({ startPoints: 300 }), 300);
  for (const v of [undefined, 0, -5, 1.5, 100000, '300', null]) assert.equal(L.startPoints({ startPoints: v }), 100, String(v));
  assert.equal(L.startPoints(null), 100);
  assert.deepEqual(L.START_POINTS, [50, 100, 300, 1000]);
  assert.equal(L.createState(300).host.points, 300);
  assert.equal(L.createState().host.points, 100);
  assert.deepEqual(L.createState().log, []);
  assert.deepEqual(L.normalizeState({ seq: 1, phase: 'lobby' }).log, []);
  assert.equal(L.normalizeState({ seq: 1, phase: 'lobby', host: { points: 250 } }).host.points, 250);
});

test('記録: 結果が出ると state.log の先頭に1件入り、30件で切れる', () => {
  const settings = { mode: 'points', unit: 10 };
  let st = L.startMatch(L.createState(), 'u1');
  st = L.applyThrow(st, 'parent', { dice: [4, 4, 6], seed: 1 }, settings, 1000).state;
  const { state, result } = L.applyThrow(st, 'child', { dice: [1, 2, 3], seed: 2 }, settings, 2000, { childName: 'たろう' });
  assert.equal(result.winner, 'parent');
  const e = state.log[0];
  assert.equal(state.log.length, 1);
  assert.deepEqual({ n: e.n, at: e.at, uid: e.uid, name: e.name, round: e.round, w: e.w, m: e.m, pt: e.pt, dr: e.dr }, { n: 1, at: 2000, uid: 'u1', name: 'たろう', round: 1, w: 'parent', m: 2, pt: 20, dr: 0 });
  assert.deepEqual(e.p, { dice: [4, 4, 6], hand: { type: 'me', value: 6, label: '6の目' } });
  assert.deepEqual(e.c, { dice: [1, 2, 3], hand: { type: 'hifumi', value: 0, label: 'ヒフミ' } });
  // 親がヒフミで即決着 → c は null、n は 2
  let s2 = L.startMatch(L.nextMatch(state), 'u2');
  s2 = L.applyThrow(s2, 'parent', { dice: [1, 2, 3], seed: 3 }, settings, 3000, { childName: 'はなこ' }).state;
  assert.equal(s2.log[0].n, 2); assert.equal(s2.log[0].c, null); assert.equal(s2.log[0].w, 'child'); assert.equal(s2.log[0].pt, -20);
  assert.equal(s2.log[1].n, 1);
  // 30 件で切れる
  let s3 = s2;
  for (let i = 0; i < 40; i++) { s3 = L.startMatch(L.nextMatch(s3), 'u3'); s3 = L.applyThrow(s3, 'parent', { dice: [1, 2, 3], seed: i }, settings, 4000 + i).state; }
  assert.equal(s3.log.length, L.LOG_MAX); assert.equal(L.LOG_MAX, 30); assert.equal(s3.log[0].n, 42);
  // 飲みモードでは dr に負けた側の飲む回数
  let s4 = L.startMatch(L.createState(), 'u1');
  s4 = L.applyThrow(s4, 'parent', { dice: [1, 2, 3], seed: 1 }, { mode: 'drink', drinkUnit: 'sip' }, 1).state;
  assert.equal(s4.log[0].dr, 2);
  // 引き分けでは記録しない
  let s5 = L.startMatch(L.createState(), 'u1');
  s5 = L.applyThrow(s5, 'parent', { dice: [4, 4, 6], seed: 1 }, settings, 1).state;
  s5 = L.applyThrow(s5, 'child', { dice: [6, 2, 2], seed: 1 }, settings, 2).state;
  assert.equal(s5.phase, 'parent'); assert.deepEqual(s5.log, []);
});

test('resetScores: 親の点数を持ち点に戻し、勝敗・飲みを 0 にする。対戦中は不可', () => {
  const settings = { mode: 'points', unit: 10, startPoints: 300 };
  let st = L.startMatch(L.createState(300), 'u1');
  st = L.applyThrow(st, 'parent', { dice: [4, 4, 6], seed: 1 }, settings, 1).state;
  assert.throws(() => L.resetScores(st, 300), /対戦中/);
  st = L.applyThrow(st, 'child', { dice: [1, 2, 3], seed: 2 }, settings, 2).state;
  assert.equal(st.phase, 'result'); assert.equal(st.host.points, 320); assert.equal(st.host.wins, 1);
  const r = L.resetScores(st, 300);
  assert.deepEqual(r.host, { points: 300, wins: 0, losses: 0, drinks: 0 });
  assert.equal(r.seq, st.seq + 1);
  assert.equal(r.phase, 'lobby'); assert.equal(r.match, null); assert.equal(r.result, null);
  assert.equal(r.log.length, 1, '記録は残す');
  assert.equal(L.resetScores(L.createState(), 50).host.points, 50);
});

// ---------- 複数人対戦(親1人 対 子2〜4人) ----------
test('卓の人数: tableSize は 1〜4 の整数だけ採用、それ以外(設定の無い前からの部屋も)は 4', () => {
  assert.equal(L.MAX_TABLE, 4);
  for (const v of [1, 2, 3, 4]) assert.equal(L.tableSize({ table: v }), v);
  for (const v of [undefined, 0, 5, 1.5, '2', null]) assert.equal(L.tableSize({ table: v }), L.DEFAULT_TABLE, String(v));
  assert.equal(L.tableSize(null), 4);
});

test('複数人: startMatch に並びを渡すと全員が卓に着く(重複は1人に、5人目からは入れない)', () => {
  const s = L.startMatch(L.createState(), ['a', 'b', 'a', 'c']);
  assert.deepEqual(s.match.uids, ['a', 'b', 'c']);
  assert.deepEqual(Object.keys(s.match.kids), ['a', 'b', 'c']);
  assert.equal(s.match.turn, 0);
  assert.equal(s.phase, 'parent');
  assert.equal(L.currentChild(s), null, '親の番の間は、子の番の人はいない');
  assert.deepEqual(L.startMatch(L.createState(), ['a', 'b', 'c', 'd', 'e']).match.uids, ['a', 'b', 'c', 'd']);
  assert.throws(() => L.startMatch(L.createState(), []), /相手/);
});

test('複数人: 親が役を決めたら子が順番に振り、1人ずつ親と勝負が決まる。引き分けは点が動かず次の人へ', () => {
  let s = L.startMatch(L.createState(), ['a', 'b', 'c']);
  let r = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS, 1); // 親 5の目
  assert.equal(r.state.phase, 'child'); assert.deepEqual(r.settled, []); assert.equal(r.result, null);
  s = r.state;
  assert.equal(L.currentChild(s), 'a');
  assert.equal(L.canThrow(s, 'child', 'a'), true);
  assert.equal(L.canThrow(s, 'child', 'b'), false, '番でない人は振れない');
  assert.equal(L.verdictFor(s.match, 'a'), null, 'まだ決まっていない');
  // a: 1投目は役なし → まだ a の番
  r = L.applyThrow(s, 'child', roll([1, 3, 6]), SETTINGS, 2);
  assert.equal(L.currentChild(r.state), 'a'); assert.deepEqual(r.settled, []);
  assert.equal(r.state.lastThrow.uid, 'a');
  // a: 6ゾロ → a の勝ち ×3。対戦は続く
  r = L.applyThrow(r.state, 'child', roll([6, 6, 6]), SETTINGS, 3, { names: { a: 'あ', b: 'い', c: 'う' } });
  assert.equal(r.result, null); assert.equal(r.state.phase, 'child');
  assert.equal(r.settled.length, 1);
  assert.deepEqual([r.settled[0].childUid, r.settled[0].winner, r.settled[0].mult], ['a', 'child', 3]);
  assert.deepEqual(r.settled[0].deltas.child, { points: 30, drinks: 0, wins: 1, losses: 0 });
  assert.deepEqual(r.state.host, { points: 70, wins: 0, losses: 1, drinks: 3 });
  assert.equal(L.currentChild(r.state), 'b');
  assert.deepEqual(L.verdictFor(r.state.match, 'a'), { winner: 'child', mult: 3 });
  assert.equal(L.verdictFor(r.state.match, 'b'), null);
  assert.equal(r.state.log[0].name, 'あ');
  // b: ヒフミ → 親の勝ち ×2
  r = L.applyThrow(r.state, 'child', roll([1, 2, 3]), SETTINGS, 4, { names: { a: 'あ', b: 'い', c: 'う' } });
  assert.deepEqual([r.settled[0].childUid, r.settled[0].winner, r.settled[0].mult], ['b', 'parent', 2]);
  assert.equal(r.state.lastThrow.uid, 'b');
  assert.equal(L.currentChild(r.state), 'c');
  // c: 5の目(親と同じ)→ 引き分け。振り直さずに対戦終了
  r = L.applyThrow(r.state, 'child', roll([4, 4, 5]), SETTINGS, 5, { names: { a: 'あ', b: 'い', c: 'う' } });
  assert.equal(r.state.phase, 'result');
  assert.equal(r.state.match.round, 1, '複数人のときは振り直さない');
  assert.deepEqual([r.settled[0].childUid, r.settled[0].winner, r.settled[0].mult], ['c', 'draw', 0]);
  assert.deepEqual(r.settled[0].deltas.child, { points: 0, drinks: 0, wins: 0, losses: 0 });
  assert.equal(r.result.multi, true);
  assert.deepEqual(r.result.rows.map((x) => [x.childUid, x.winner, x.mult]), [['a', 'child', 3], ['b', 'parent', 2], ['c', 'draw', 0]]);
  assert.deepEqual(r.result.deltas.parent, { points: -10, drinks: 3, wins: 1, losses: 1 });
  assert.deepEqual(r.state.host, { points: 90, wins: 1, losses: 1, drinks: 3 });
  assert.deepEqual(r.state.result, r.result);
  assert.equal(r.result.parentHand.label, '5の目');
  assert.deepEqual(L.resultRows(r.result), r.result.rows);
  // 記録は1人につき1件(新しい順)
  assert.deepEqual(r.state.log.map((e) => [e.n, e.uid, e.name, e.w, e.m, e.pt]), [[3, 'c', 'う', 'draw', 0, 0], [2, 'b', 'い', 'parent', 2, 20], [1, 'a', 'あ', 'child', 3, -30]]);
  assert.equal(L.canThrow(r.state, 'child'), false);
  assert.equal(L.startMatch(r.state, ['a', 'b', 'c']).phase, 'parent', '同じメンバーでもう一回できる');
});

test('複数人: 親がヒフミ・ションベンなら、子は全員振らずに勝ち', () => {
  const s = L.startMatch(L.createState(), ['a', 'b', 'c']);
  const r = L.applyThrow(s, 'parent', roll([1, 2, 3]), SETTINGS, 1);
  assert.equal(r.state.phase, 'result');
  assert.equal(r.settled.length, 3);
  assert.deepEqual(r.result.rows.map((x) => [x.childUid, x.winner, x.mult, x.childHand]), [['a', 'child', 2, null], ['b', 'child', 2, null], ['c', 'child', 2, null]]);
  assert.deepEqual(r.result.deltas.parent, { points: -60, drinks: 6, wins: 0, losses: 3 });
  assert.deepEqual(r.state.host, { points: 40, wins: 0, losses: 3, drinks: 6 });
  assert.deepEqual(r.state.log.map((e) => [e.n, e.uid, e.c]), [[3, 'c', null], [2, 'b', null], [1, 'a', null]]);
  const r2 = L.applyThrow(s, 'parent', roll([3, 2, 5], true), SETTINGS, 1);
  assert.deepEqual(r2.result.rows.map((x) => [x.winner, x.mult]), [['child', 1], ['child', 1], ['child', 1]]);
});

test('1対1は今までどおり: 結果は1件の形、引き分けはもう一度。resultRows は1件の並びにする', () => {
  let s = L.startMatch(L.createState(), ['a']);
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS).state;
  const draw = L.applyThrow(s, 'child', roll([4, 4, 5]), SETTINGS);
  assert.equal(draw.state.phase, 'parent'); assert.equal(draw.state.match.round, 2); assert.deepEqual(draw.settled, []);
  const r = L.applyThrow(s, 'child', roll([6, 6, 6]), SETTINGS);
  assert.equal(r.result.multi, undefined);
  assert.deepEqual([r.result.winner, r.result.mult, r.result.childUid], ['child', 3, 'a']);
  assert.deepEqual(r.settled, [r.result]);
  assert.deepEqual(L.resultRows(r.result), [r.result]);
  assert.deepEqual(L.resultRows(null), []);
});

test('normalizeState: 前の版の形(childUid / child)を読め、同期で欠けた複数人の状態でも進行できる', () => {
  const hand = { type: 'me', value: 5, mult: 1, label: '5の目', lose: false, rank: 105 };
  const old = { seq: 2, phase: 'child', match: { childUid: 'u', round: 1, parent: { throws: [{ dice: [2, 2, 5], seed: 1, shonben: false, hand, at: 1 }], hand, done: true }, child: { done: false } } };
  const n = L.normalizeState(old);
  assert.deepEqual(n.match.uids, ['u']);
  assert.deepEqual(n.match.kids.u, { throws: [], hand: null, done: false });
  assert.equal(n.match.childUid, undefined);
  assert.equal(L.currentChild(old), 'u');
  assert.equal(L.applyThrow(old, 'child', roll([6, 6, 6]), SETTINGS).result.winner, 'child');
  // 複数人: Firebase は空配列と null を保存せず、配列は番号つきの形で返ることがある
  let s = L.startMatch(L.createState(), ['a', 'b']);
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS).state;
  s = L.applyThrow(s, 'child', roll([6, 6, 6]), SETTINGS).state;
  const stripped = JSON.parse(JSON.stringify(s), (k, v) => (v === null || (Array.isArray(v) && v.length === 0) ? undefined : v));
  stripped.match.uids = { 0: 'a', 1: 'b' };
  assert.equal(stripped.match.kids.b.throws, undefined);
  assert.deepEqual(L.normalizeState(stripped), s);
  assert.equal(L.currentChild(stripped), 'b');
  const r = L.applyThrow(stripped, 'child', roll([1, 1, 3]), SETTINGS);
  assert.equal(r.state.phase, 'result');
  assert.deepEqual(r.result.rows.map((x) => x.winner), ['child', 'parent']);
  // 結果の並びが番号つきの形で返っても読める
  const res = JSON.parse(JSON.stringify(r.state));
  res.result.rows = { 0: res.result.rows[0], 1: res.result.rows[1] };
  assert.equal(L.resultRows(L.normalizeState(res).result).length, 2);
});

// ---------- 親(先に振る人)を選ぶ・リスナー同士 ----------
test('対戦の形と卓の人数: 設定が無ければ「配信者 対 リスナー・4人まで」。リスナー同士は別に覚え、無ければ1対1', () => {
  assert.equal(L.vsMode(null), 'host');
  assert.equal(L.vsMode({ vs: 'guest' }), 'guest');
  assert.equal(L.vsMode({ vs: 'tour' }), 'tour');
  assert.equal(L.vsMode({ vs: 'xxx' }), 'host');
  assert.equal(L.tableSize({ vs: 'guest' }), 1);
  assert.equal(L.tableSize({ vs: 'guest', gtable: 3, table: 2 }), 3);
  assert.equal(L.tableSize({ vs: 'host', gtable: 3, table: 2 }), 2);
  assert.equal(L.tableSize({ vs: 'guest', gtable: 9 }), 1);
  assert.equal(L.HOST, 'host');
});

test('先攻を選ぶ: リスナーを親にすると、そのリスナーが先に振り、配信者は子として後から振る', () => {
  let s = L.startMatch(L.createState(), ['host'], { parent: 'kid1' });
  assert.deepEqual(s.match, { uids: ['host'], turn: 0, round: 1, parent: { throws: [], hand: null, done: false }, kids: { host: { throws: [], hand: null, done: false } }, puid: 'kid1' });
  assert.equal(L.parentOf(s.match), 'kid1');
  assert.deepEqual(L.turnOf(s), { by: 'parent', uid: 'kid1' });
  assert.equal(L.canThrow(s, 'parent', 'kid1'), true);
  assert.equal(L.canThrow(s, 'parent', 'host'), false, '親でない人は先に振れない');
  let r = L.applyThrow(s, 'parent', roll([2, 2, 5]), SETTINGS, 1); // kid1 5の目
  assert.deepEqual(r.state.lastThrow.uid, 'kid1');
  assert.deepEqual(L.turnOf(r.state), { by: 'child', uid: 'host' });
  r = L.applyThrow(r.state, 'child', roll([6, 6, 6]), SETTINGS, 2, { names: { kid1: 'うさ', host: 'おやま' } }); // 配信者 6ゾロ → 配信者(子)の勝ち ×3
  assert.equal(r.state.phase, 'result');
  assert.deepEqual([r.result.winner, r.result.mult, r.result.childUid, r.result.parentUid], ['child', 3, 'host', 'kid1']);
  assert.deepEqual(r.state.host, { points: 130, wins: 1, losses: 0, drinks: 0 }, '配信者は子としての増減を受け取る');
  assert.deepEqual(r.result.deltas.parent, { points: -30, drinks: 3, wins: 0, losses: 1 }, '親(リスナー)ぶんは親機が players に書く');
  const e = r.state.log[0];
  assert.deepEqual([e.uid, e.name, e.pu, e.pn, e.w, e.pt], ['host', 'おやま', 'kid1', 'うさ', 'child', -30]);
  assert.equal(L.turnOf(r.state), null);
  // 親が配信者のときは今までどおり(puid も parentUid も付かない)
  const h = L.startMatch(L.createState(), ['kid1'], { parent: 'host' });
  assert.equal(h.match.puid, undefined);
  assert.deepEqual(L.turnOf(h), { by: 'parent', uid: 'host' });
  assert.equal(L.applyThrow(h, 'parent', roll([2, 2, 5]), SETTINGS).state.lastThrow.uid, undefined);
});

test('リスナー同士: 配信者の成績は動かず、親(リスナー)対 子(リスナー)で勝負が決まる。親は子の並びに入らない', () => {
  let s = L.startMatch(L.createState(), ['a', 'b', 'c'], { parent: 'a' });
  assert.deepEqual(s.match.uids, ['b', 'c']);
  assert.equal(s.match.puid, 'a');
  s = L.applyThrow(s, 'parent', roll([4, 4, 6]), SETTINGS, 1).state; // a 6の目
  let r = L.applyThrow(s, 'child', roll([1, 2, 3]), SETTINGS, 2, { names: { a: 'あ', b: 'い', c: 'う' } }); // b ヒフミ → a の勝ち ×2
  assert.deepEqual([r.settled[0].parentUid, r.settled[0].childUid, r.settled[0].winner, r.settled[0].mult], ['a', 'b', 'parent', 2]);
  r = L.applyThrow(r.state, 'child', roll([5, 5, 5]), SETTINGS, 3, { names: { a: 'あ', b: 'い', c: 'う' } }); // c 5ゾロ → c の勝ち ×3
  assert.equal(r.state.phase, 'result');
  assert.equal(r.result.multi, true);
  assert.equal(r.result.parentUid, 'a');
  assert.deepEqual(r.result.deltas.parent, { points: -10, drinks: 3, wins: 1, losses: 1 });
  assert.deepEqual(r.state.host, { points: 100, wins: 0, losses: 0, drinks: 0 }, '配信者は出ていないので動かない');
  assert.deepEqual(r.state.log.map((e) => [e.pu, e.pn, e.uid, e.w]), [['a', 'あ', 'c', 'child'], ['a', 'あ', 'b', 'parent']]);
  // 親が負け役なら、子は全員振らずに勝ち(リスナーが親でも同じ)
  const lose = L.applyThrow(L.startMatch(L.createState(), ['b', 'c'], { parent: 'a' }), 'parent', roll([1, 2, 3]), SETTINGS, 1);
  assert.deepEqual(lose.settled.map((x) => [x.parentUid, x.childUid, x.winner, x.mult]), [['a', 'b', 'child', 2], ['a', 'c', 'child', 2]]);
  // 1対1の引き分けは、リスナー同士でも両方もう一度(親はそのまま)
  let d = L.startMatch(L.createState(), ['b'], { parent: 'a' });
  d = L.applyThrow(d, 'parent', roll([2, 2, 5]), SETTINGS).state;
  d = L.applyThrow(d, 'child', roll([4, 4, 5]), SETTINGS).state;
  assert.equal(d.phase, 'parent'); assert.equal(d.match.round, 2); assert.equal(d.match.puid, 'a');
  assert.deepEqual(L.turnOf(d), { by: 'parent', uid: 'a' });
});

test('戦歴: 誰が誰に何勝何敗かを state.vs に数える(引き分けは数えない)。点数リセットで消える', () => {
  let s = L.startMatch(L.createState(), ['b'], { parent: 'a' });
  s = L.applyThrow(s, 'parent', roll([4, 4, 6]), SETTINGS).state;
  s = L.applyThrow(s, 'child', roll([1, 2, 3]), SETTINGS).state; // a の勝ち
  assert.deepEqual(L.versus(s.vs, 'a', 'b'), { w: 1, l: 0 });
  assert.deepEqual(L.versus(s.vs, 'b', 'a'), { w: 0, l: 1 }, '逆から見ると勝ち負けが入れ替わる');
  s = L.startMatch(s, ['a'], { parent: 'b' }); // 先攻を入れ替えても同じ2人の戦歴に足される
  s = L.applyThrow(s, 'parent', roll([4, 4, 6]), SETTINGS).state;
  s = L.applyThrow(s, 'child', roll([1, 2, 3]), SETTINGS).state; // b の勝ち
  assert.deepEqual(L.versus(s.vs, 'a', 'b'), { w: 1, l: 1 });
  s = L.startMatch(s, ['a']); // 配信者(親)対 a → a の勝ち
  s = L.applyThrow(s, 'parent', roll([1, 2, 3]), SETTINGS).state;
  assert.deepEqual(L.versus(s.vs, 'host', 'a'), { w: 0, l: 1 });
  assert.deepEqual(L.versus(s.vs, 'a', 'host'), { w: 1, l: 0 });
  assert.deepEqual(L.versus(s.vs, 'x', 'y'), { w: 0, l: 0 });
  assert.deepEqual(L.versus(undefined, 'x', 'y'), { w: 0, l: 0 });
  assert.equal(L.versusPairs(s.vs).length, 2);
  assert.deepEqual(L.versusPairs(null), []);
  // 複数人の引き分けは数えない
  let m = L.startMatch(L.createState(), ['a', 'b']);
  m = L.applyThrow(m, 'parent', roll([2, 2, 5]), SETTINGS).state;
  m = L.applyThrow(m, 'child', roll([4, 4, 5]), SETTINGS).state;
  assert.equal(m.vs, undefined);
  // 点数リセットで戦歴も 0 から
  assert.equal(L.resetScores(s, 100).vs, undefined);
  // 同期で読み戻しても壊れない(vs が壊れた値なら捨てる)
  assert.equal(L.normalizeState({ ...s, vs: 'x' }).vs, undefined);
  assert.deepEqual(L.normalizeState(JSON.parse(JSON.stringify(s))).vs, s.vs);
});

test('戦歴: 前の版の部屋(vs が無い)は、最初の決着のときに、それまでの配信者の戦歴を引き継ぐ', () => {
  let s = L.startMatch(L.createState(), ['a']);
  s = L.applyThrow(s, 'parent', roll([4, 4, 6]), SETTINGS).state;
  const legacyVs = { a: { w: 2, l: 1 }, zzz: { w: 0, l: 3 }, none: { w: 0, l: 0 }, bad: null };
  s = L.applyThrow(s, 'child', roll([1, 2, 3]), SETTINGS, 1, { legacyVs }).state; // 配信者の勝ち
  assert.deepEqual(L.versus(s.vs, 'host', 'a'), { w: 3, l: 1 });
  assert.deepEqual(L.versus(s.vs, 'host', 'zzz'), { w: 0, l: 3 });
  assert.deepEqual(L.versus(s.vs, 'zzz', 'host'), { w: 3, l: 0 });
  assert.equal(L.versusPairs(s.vs).length, 2);
  // もう vs がある部屋では引き継ぎ直さない
  let t = L.startMatch(s, ['a']);
  t = L.applyThrow(t, 'parent', roll([1, 2, 3]), SETTINGS, 2, { legacyVs: { a: { w: 99, l: 99 } } }).state;
  assert.deepEqual(L.versus(t.vs, 'host', 'a'), { w: 3, l: 2 });
});

// ---------- トーナメント ----------
test('トーナメント表: 4人・8人はそのまま、5人は3人が不戦勝で2回戦へ、2人は決勝だけ', () => {
  const t4 = L.createTour(['a', 'b', 'c', 'd']);
  assert.deepEqual(t4.rounds, [[{ a: 'a', b: 'c', w: '' }, { a: 'b', b: 'd', w: '' }], [{ a: '', b: '', w: '' }]]);
  assert.equal(t4.champ, '');
  assert.deepEqual(L.tourNext(t4), { r: 0, i: 0 });
  assert.equal(L.tourRoundName(t4, 0), '準決勝'); assert.equal(L.tourRoundName(t4, 1), '決勝');
  const t8 = L.createTour(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.deepEqual(t8.rounds.map((r) => r.length), [4, 2, 1]);
  assert.deepEqual([0, 1, 2].map((r) => L.tourRoundName(t8, r)), ['1回戦', '準決勝', '決勝']);
  const t5 = L.createTour(['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(t5.rounds[0], [{ a: 'a', b: 'e', w: '' }, { a: 'b', b: '', w: 'b', bye: true }, { a: 'c', b: '', w: 'c', bye: true }, { a: 'd', b: '', w: 'd', bye: true }]);
  assert.deepEqual(t5.rounds[1], [{ a: '', b: 'b', w: '' }, { a: 'c', b: 'd', w: '' }], '不戦勝の人は2回戦の席に入っている');
  assert.deepEqual(L.tourNext(t5), { r: 0, i: 0 }, '早い回戦の試合から');
  const t2 = L.createTour(['a', 'b']);
  assert.deepEqual(t2.rounds, [[{ a: 'a', b: 'b', w: '' }]]);
  assert.equal(L.tourRoundName(t2, 0), '決勝');
  const t3 = L.createTour(['a', 'b', 'c']);
  assert.deepEqual(t3.rounds, [[{ a: 'a', b: 'c', w: '' }, { a: 'b', b: '', w: 'b', bye: true }], [{ a: '', b: 'b', w: '' }]]);
  // 重複は1人に、17人目からは入れない、1人では作れない
  assert.equal(L.createTour(Array.from({ length: 20 }, (_, i) => `p${i}`)).ids.length, 16);
  assert.deepEqual(L.createTour(['a', 'a', 'b']).ids, ['a', 'b']);
  assert.throws(() => L.createTour(['a']), /2人/);
  // rng を渡すと並びが混ざる(同じ人たちのまま)
  const mixed = L.createTour(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], seeded(3));
  assert.deepEqual(mixed.ids.slice().sort(), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.notDeepEqual(mixed.ids, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
});

test('トーナメント: 試合ごとに1対1で戦い、勝った人が上がって、最後に優勝が決まる。先攻は選べる', () => {
  const settings = { mode: 'points', unit: 10 };
  let s = L.startTour(L.createState(), ['a', 'b', 'c', 'host']);
  assert.equal(s.phase, 'lobby');
  assert.deepEqual(s.tour.rounds[0], [{ a: 'a', b: 'c', w: '' }, { a: 'b', b: 'host', w: '' }]);
  assert.throws(() => L.startMatch(s, ['x']), /トーナメント/, 'トーナメント中はふつうの対戦を始められない');
  assert.throws(() => L.startTour(s, ['x', 'y']), /始まっています/);
  // 準決勝1: 先攻は c を選ぶ(表の下の人)
  s = L.startTourMatch(s, 'c');
  assert.deepEqual([s.match.puid, s.match.uids, s.match.tour], ['c', ['a'], { r: 0, i: 0 }]);
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), settings).state;
  s = L.applyThrow(s, 'child', roll([4, 4, 5]), settings).state; // 引き分け → もう一度(決着するまで)
  assert.equal(s.phase, 'parent'); assert.equal(s.tour.rounds[0][0].w, '');
  s = L.applyThrow(s, 'parent', roll([2, 2, 5]), settings).state;
  s = L.applyThrow(s, 'child', roll([6, 6, 6]), settings).state; // a(子)の勝ち
  assert.equal(s.phase, 'result');
  assert.equal(s.tour.rounds[0][0].w, 'a');
  assert.equal(s.tour.rounds[1][0].a, 'a');
  assert.equal(L.tourStatus(s.tour, 'a'), 'in'); assert.equal(L.tourStatus(s.tour, 'c'), 'out'); assert.equal(L.tourStatus(s.tour, 'zzz'), null);
  // 準決勝2: 先攻を指定しなければ表の上の人(b)。相手は配信者
  s = L.startTourMatch(L.nextMatch(s));
  assert.deepEqual([L.parentOf(s.match), s.match.uids, s.match.tour], ['b', ['host'], { r: 0, i: 1 }]);
  s = L.applyThrow(s, 'parent', roll([1, 2, 3]), settings).state; // b ヒフミ → 配信者の勝ち
  assert.equal(s.tour.rounds[0][1].w, 'host');
  assert.deepEqual(s.tour.rounds[1][0], { a: 'a', b: 'host', w: '' });
  assert.deepEqual(L.tourNext(s.tour), { r: 1, i: 0 });
  assert.equal(s.host.points, 120);
  // 決勝: 配信者が先攻
  s = L.startTourMatch(L.nextMatch(s), 'host');
  assert.equal(s.match.puid, undefined, '配信者が親のときは puid を持たない');
  assert.deepEqual(s.match.uids, ['a']);
  s = L.applyThrow(s, 'parent', roll([4, 4, 6]), settings).state;
  s = L.applyThrow(s, 'child', roll([5, 5, 5]), settings).state; // a の勝ち
  assert.equal(s.tour.champ, 'a');
  assert.equal(L.tourStatus(s.tour, 'a'), 'champ'); assert.equal(L.tourStatus(s.tour, 'host'), 'out');
  assert.equal(L.tourNext(s.tour), null);
  assert.throws(() => L.startTourMatch(L.nextMatch(s)), /次の試合/);
  // 終える: 表が消えて、ふつうの対戦に戻れる
  const e = L.endTour(L.nextMatch(s));
  assert.equal(e.tour, undefined); assert.equal(e.phase, 'lobby');
  assert.equal(L.startMatch(e, ['x']).phase, 'parent');
  // 優勝が決まったあとは、終える前でも次のトーナメントを始められる
  assert.equal(L.startTour(L.nextMatch(s), ['x', 'y']).tour.champ, '');
});

test('トーナメント: 対戦中は始める・終えるができない。同期で欠けた表(空文字・番号つきの並び)も読み戻せる', () => {
  let s = L.startTour(L.createState(), ['a', 'b', 'c']);
  const m = L.startTourMatch(s);
  assert.throws(() => L.endTour(m), /対戦中/);
  assert.throws(() => L.startTour(m, ['x', 'y']), /対戦中/);
  // Firebase は空配列と null を保存せず、配列は番号つきの形で返ることがある
  const stripped = JSON.parse(JSON.stringify(m), (k, v) => (v === null || (Array.isArray(v) && v.length === 0) ? undefined : v));
  stripped.tour.rounds = { 0: { 0: stripped.tour.rounds[0][0], 1: stripped.tour.rounds[0][1] }, 1: { 0: stripped.tour.rounds[1][0] } };
  stripped.tour.ids = { 0: 'a', 1: 'b', 2: 'c' };
  assert.deepEqual(L.normalizeState(stripped), m);
  const r = L.applyThrow(stripped, 'parent', roll([1, 2, 3]), { mode: 'points', unit: 10 }); // a ヒフミ → c の勝ち
  assert.equal(r.state.tour.rounds[0][0].w, 'c');
  assert.deepEqual(r.state.tour.rounds[1][0], { a: 'c', b: 'b', w: '' });
  // 表として読めないものは捨てる。表が無い状態は今までと同じ形
  assert.equal(L.normalizeState({ seq: 1, phase: 'lobby', tour: { rounds: [] } }).tour, undefined);
  assert.equal(L.normalizeState({ seq: 1, phase: 'lobby', tour: 'x' }).tour, undefined);
  assert.equal('tour' in L.normalizeState(undefined), false);
  assert.deepEqual(L.normalizeState(undefined), L.createState());
});

test('壊れた状態への備え: 相手のいない対戦はロビーに戻し、形のおかしいトーナメント表は捨てる(進行が止まらない)', () => {
  // 親と同じ人しか子にいない(= 相手がいない)対戦: だれの番にもならず止まってしまうので、ロビーに戻す
  const stuck = { seq: 5, phase: 'child', match: { puid: 'a', uids: ['a'], turn: 0, round: 1, parent: { done: true }, kids: { a: { done: false } } } };
  const n = L.normalizeState(stuck);
  assert.equal(n.match, null); assert.equal(n.phase, 'lobby'); assert.equal(n.result, null);
  assert.equal(L.startMatch(stuck, ['b']).phase, 'parent', '次の対戦を始められる');
  // 回戦ごとに試合数が半分になっていない表は使わない
  const good = L.createTour(['a', 'b', 'c', 'd']);
  assert.ok(L.normalizeState({ seq: 1, phase: 'lobby', tour: good }).tour);
  assert.equal(L.normalizeState({ seq: 1, phase: 'lobby', tour: { ...good, rounds: [good.rounds[0]] } }).tour, undefined, '決勝の回戦が無い');
  assert.equal(L.normalizeState({ seq: 1, phase: 'lobby', tour: { ...good, rounds: [good.rounds[0], []] } }).tour, undefined);
  assert.equal(L.normalizeState({ seq: 1, phase: 'lobby', tour: { ...good, rounds: [good.rounds[0], good.rounds[0]] } }).tour, undefined);
  // 表が捨てられた状態でトーナメントの試合が決着しても落ちない(ふつうの対戦として終わる)
  let s = L.startTourMatch(L.startTour(L.createState(), ['a', 'b', 'c', 'd']));
  s.tour.rounds = [s.tour.rounds[0]];
  const r = L.applyThrow(s, 'parent', roll([1, 2, 3]), SETTINGS);
  assert.equal(r.state.phase, 'result'); assert.equal(r.state.tour, undefined);
});
