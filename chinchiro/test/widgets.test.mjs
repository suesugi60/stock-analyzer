import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const W = require('../widgets.js');

test('diceHtml: 3つのミニサイコロ。4 の目は <i> が4つ', () => {
  const h = W.diceHtml([4, 5, 6]);
  assert.equal((h.match(/class="mdice"/g) || []).length, 3);
  assert.ok(/data-n="4">(<i[^>]*><\/i>){4}<\/span>/.test(h), h);
  assert.ok(W.diceHtml([9, 0, 'x']).includes('?'));
  assert.ok(W.diceHtml(null).includes('?'));
});

test('throwsHtml: 投げた順に出目と役名', () => {
  const h = W.throwsHtml([{ dice: [2, 4, 6], hand: null }, { dice: [3, 3, 5], hand: { type: 'me', value: 5, label: '5の目' } }]);
  assert.ok(h.startsWith('<div class="throws">'));
  assert.ok(h.indexOf('目なし') < h.indexOf('5の目'));
  assert.equal((h.match(/class="mdice"/g) || []).length, 6);
  assert.equal(W.throwsHtml([]), '');
  assert.equal(W.throwsHtml(undefined), '');
});

test('legendHtml / rulesHtml: 倍率と部屋の設定が入る', () => {
  assert.ok(W.legendHtml().includes('ピンゾロ ×5'));
  assert.ok(W.legendHtml().includes('ヒフミ ×2払い'));
  assert.ok(W.legendHtml().includes('目 ×1 ＞ 目なし ＞ ヒフミ ×2払い'), '目なしはいちばん弱い役として順位に出す');
  const rules = W.rulesHtml({ mode: 'points', unit: 10 });
  assert.ok(rules.includes('各3投まで') && rules.includes('いちばん弱い') && rules.includes('引き分け'), rules);
  const h = W.rulesHtml({ mode: 'both', unit: 20, drinkUnit: 'half', startPoints: 300 });
  for (const s of ['ルール', 'ピンゾロ', '×5', 'シゴロ', '×2', 'ヒフミ', '2倍', 'ションベン', '持ち点 300', '1戦 20点', '半分', '40点']) assert.ok(h.includes(s), s);
  const d = W.rulesHtml({ mode: 'drink', drinkUnit: 'sip' });
  assert.ok(!d.includes('持ち点') && d.includes('1口 × 2'));
  assert.ok(W.rulesHtml({ mode: 'points', unit: 10 }).includes('持ち点 100'));
  assert.ok(W.rulesHtml(null).includes('ピンゾロ'));
});

test('logHtml: 自分の行に mine、非表示の人は？？？、点は親から見た符号', () => {
  const log = [
    { n: 2, uid: 'u2', name: '<b>x</b>', round: 1, p: { dice: [1, 2, 3], hand: { type: 'hifumi', value: 0, label: 'ヒフミ' } }, c: null, w: 'child', m: 2, pt: -20, dr: 2 },
    { n: 1, uid: 'u1', name: 'たろう', round: 2, p: { dice: [4, 4, 6], hand: { type: 'me', value: 6, label: '6の目' } }, c: { dice: [2, 2, 5], hand: { type: 'me', value: 5, label: '5の目' } }, w: 'parent', m: 1, pt: 10, dr: 0 },
  ];
  const h = W.logHtml(log, { meUid: 'u1', players: { u2: { hidden: true } }, settings: { mode: 'both', drinkUnit: 'sip' } });
  assert.equal((h.match(/class="log-row/g) || []).length, 2);
  assert.ok(h.includes('log-row mine'));
  assert.ok(h.includes('？？？') && !h.includes('<b>x</b>'));
  for (const s of ['#2', '(振らず)', '-20点', '🍺×2', '#1', 'たろう', '+10点', '親の勝ち', '2回戦']) assert.ok(h.includes(s), s);
  assert.ok(!W.logHtml(log, { settings: { mode: 'points' } }).includes('🍺'));
  assert.ok(!W.logHtml(log, { settings: { mode: 'drink' } }).includes('点'));
  assert.ok(W.logHtml([], {}).includes('まだ対戦がありません'));
  assert.ok(W.logHtml(undefined, {}).includes('まだ対戦がありません'));
});

test('resultSummary: 誰がどうやって勝ったかを文で返す(見出し・理由・支払い)', () => {
  const H = (type, value, label, mult, lose) => ({ type, value, label, mult, lose });
  const names = { host: 'おやま', child: 'うさ' };
  const pts = { mode: 'points', unit: 10 };
  // 親 6の目 vs 子 ヒフミ → 親の勝ち ×2
  let r = W.resultSummary({ winner: 'parent', mult: 2, parentHand: H('me', 6, '6の目', 1, false), childHand: H('hifumi', 0, 'ヒフミ', 1, true) }, names, pts);
  assert.equal(r.headline, 'おやま の勝ち!');
  assert.ok(r.why.includes('ヒフミ') && r.why.includes('2倍'), r.why);
  assert.equal(r.pay, 'うさ → おやま に 20点');
  // 親 2の目 vs 子 4ゾロ → 子の勝ち ×3(強い役が勝つ)
  r = W.resultSummary({ winner: 'child', mult: 3, parentHand: H('me', 2, '2の目', 1, false), childHand: H('zoro', 4, '4ゾロ', 3, false) }, names, pts);
  assert.equal(r.headline, 'うさ の勝ち!');
  assert.equal(r.why, '4ゾロ(×3) ＞ 2の目(×1)');
  assert.equal(r.pay, 'おやま → うさ に 30点');
  // 親がションベンで子は振らず
  r = W.resultSummary({ winner: 'child', mult: 1, parentHand: H('shonben', 0, 'ションベン', 1, true), childHand: null }, names, pts);
  assert.ok(r.why.includes('ションベン') && r.why.includes('振らず'), r.why);
  // 飲み・両方
  r = W.resultSummary({ winner: 'parent', mult: 2, parentHand: H('shigoro', 0, 'シゴロ', 2, false), childHand: H('me', 5, '5の目', 1, false) }, names, { mode: 'drink', drinkUnit: 'sip' });
  assert.equal(r.pay, 'うさ が 1口 × 2 飲む');
  r = W.resultSummary({ winner: 'parent', mult: 2, parentHand: H('shigoro', 0, 'シゴロ', 2, false), childHand: H('me', 5, '5の目', 1, false) }, names, { mode: 'both', unit: 20, drinkUnit: 'half' });
  assert.equal(r.pay, 'うさ → おやま に 40点 ・ うさ が 半分 × 2 飲む');
  assert.equal(r.why, 'シゴロ(×2) ＞ 5の目(×1)');
  // 目なし同士は引き分け
  r = W.resultSummary({ winner: 'draw', mult: 0, parentHand: H('none', 0, '目なし', 1, false), childHand: H('none', 0, '目なし', 1, false) }, names, pts);
  assert.equal(r.headline, '引き分け! もう一度');
  assert.equal(r.why, '目なし 同士'); assert.equal(r.pay, '');
  // 名前は呼び出し側で伏せる前提(そのまま使う)。HTML には入れないので文字列のまま
  r = W.resultSummary({ winner: 'child', mult: 1, parentHand: H('none', 0, '目なし', 1, false), childHand: H('me', 1, '1の目', 1, false) }, { host: '親', child: '？？？' }, pts);
  assert.equal(r.headline, '？？？ の勝ち!'); assert.equal(r.why, '1の目(×1) ＞ 目なし');
});

test('versusList: 対戦した相手ごとに、配信者から見た勝ち負けを返す(対戦の多い順)', () => {
  const players = {
    a: { name: 'うさ', char: 'kappa', wins: 1, losses: 2 },   // 配信者の 2勝1敗
    b: { name: 'まつ', char: 'momotaro', wins: 0, losses: 1 }, // 配信者の 1勝0敗
    c: { name: 'みるだけ', wins: 0, losses: 0 },                // 対戦なし → 出さない
    d: { name: 'あらし', wins: 3, losses: 3, banned: true },    // ブロック → 出さない
    e: { name: 'ひみつ', wins: 2, losses: 3, hidden: true },    // 非表示 → 名前は ？？？
  };
  const list = W.versusList(players);
  assert.deepEqual(list.map((x) => x.uid), ['e', 'a', 'b']);
  assert.deepEqual(list[1], { uid: 'a', name: 'うさ', char: 'kappa', hidden: false, wins: 2, losses: 1, games: 3 });
  assert.equal(list[0].name, '？？？');
  assert.equal(list[0].wins, 3);
  assert.equal(list[0].losses, 2);
  assert.deepEqual(list[2], { uid: 'b', name: 'まつ', char: 'momotaro', hidden: false, wins: 1, losses: 0, games: 1 });
});

test('versusList: 同じ対戦数なら名前順。壊れた値は 0 として扱い、落ちない', () => {
  const list = W.versusList({ x: { name: 'べー', wins: 1 }, y: { name: 'あー', losses: 1 }, z: { wins: 'x', losses: -3 }, w: null, v: 'abc' });
  assert.deepEqual(list.map((x) => x.uid), ['y', 'x']);
  assert.deepEqual([list[0].wins, list[0].losses], [1, 0]);
  assert.deepEqual([list[1].wins, list[1].losses], [0, 1]);
  assert.deepEqual(W.versusList(null), []);
  assert.deepEqual(W.versusList(undefined), []);
});

test('versusText: 「2勝1敗」。まだ対戦が無ければ空文字', () => {
  assert.equal(W.versusText({ wins: 1, losses: 2 }), '2勝1敗');
  assert.equal(W.versusText({ wins: 0, losses: 0 }), '');
  assert.equal(W.versusText(null), '');
  assert.equal(W.versusText({ losses: 3 }), '3勝0敗');
});

// ---------- 複数人対戦 ----------
const HAND = (type, value, label, mult, lose) => ({ type, value, label, mult, lose });
const D = (points, drinks, wins, losses) => ({ points, drinks, wins, losses });

test('kidOutcome: 子から見た「勝ち +30点」「負け -20点 ・ 1口 × 2 飲む」「引き分け」', () => {
  const win = { winner: 'child', mult: 3, deltas: { parent: D(-30, 3, 0, 1), child: D(30, 0, 1, 0) } };
  const lose = { winner: 'parent', mult: 2, deltas: { parent: D(20, 0, 1, 0), child: D(-20, 2, 0, 1) } };
  const draw = { winner: 'draw', mult: 0, deltas: { parent: D(0, 0, 0, 0), child: D(0, 0, 0, 0) } };
  assert.deepEqual(W.kidOutcome(win, { mode: 'points', unit: 10 }), { cls: 'win', label: '勝ち', detail: '+30点' });
  assert.deepEqual(W.kidOutcome(lose, { mode: 'both', unit: 10, drinkUnit: 'sip' }), { cls: 'lose', label: '負け', detail: '-20点 ・ 1口 × 2 飲む' });
  assert.deepEqual(W.kidOutcome(lose, { mode: 'drink', drinkUnit: 'half' }), { cls: 'lose', label: '負け', detail: '半分 × 2 飲む' });
  assert.deepEqual(W.kidOutcome(win, { mode: 'drink', drinkUnit: 'half' }), { cls: 'win', label: '勝ち', detail: '' });
  assert.deepEqual(W.kidOutcome(draw, { mode: 'points', unit: 10 }), { cls: 'draw', label: '引き分け', detail: '±0点' });
  assert.equal(W.kidOutcome(null, null).cls, 'draw', '壊れた値でも落ちない');
});

test('multiSummary: 配信者から見て何勝何敗か、合計で何点動いたか', () => {
  const ph = HAND('me', 5, '5の目', 1, false);
  const rows = [
    { childUid: 'a', winner: 'child', mult: 3, deltas: { parent: D(-30, 3, 0, 1), child: D(30, 0, 1, 0) } },
    { childUid: 'b', winner: 'parent', mult: 2, deltas: { parent: D(20, 0, 1, 0), child: D(-20, 2, 0, 1) } },
    { childUid: 'c', winner: 'draw', mult: 0, deltas: { parent: D(0, 0, 0, 0), child: D(0, 0, 0, 0) } },
  ];
  let r = W.multiSummary({ multi: true, parentHand: ph, rows, deltas: { parent: D(-10, 3, 1, 1) } }, 'おやま', { mode: 'both', unit: 10, drinkUnit: 'sip' });
  assert.equal(r.headline, 'おやま 1勝1敗1分け');
  assert.equal(r.why, '親の役: 5の目(×1)');
  assert.equal(r.pay, 'おやま 合計 -10点 ・ おやま が 1口 × 3 飲む');
  assert.equal(r.kind, 'child', '勝ち数が同じなら、動いた点で決める(点が減ったので挑戦者側の勝ち)');
  // 全勝
  r = W.multiSummary({ multi: true, parentHand: ph, rows: [rows[1], rows[1]], deltas: { parent: D(40, 0, 2, 0) } }, 'おやま', { mode: 'points', unit: 10 });
  assert.equal(r.headline, 'おやま の全勝!'); assert.equal(r.pay, 'おやま 合計 +40点'); assert.equal(r.kind, 'parent');
  // 親がヒフミ: 全員が振らずに勝ち
  const hifumi = HAND('hifumi', 0, 'ヒフミ', 1, true);
  const lost = { winner: 'child', mult: 2, deltas: { parent: D(-20, 2, 0, 1), child: D(20, 0, 1, 0) } };
  r = W.multiSummary({ multi: true, parentHand: hifumi, rows: [lost, lost], deltas: { parent: D(-40, 4, 0, 2) } }, 'おやま', { mode: 'points', unit: 10 });
  assert.equal(r.headline, '挑戦者 全員の勝ち!');
  assert.ok(r.why.includes('ヒフミ') && r.why.includes('2倍') && r.why.includes('振らずに勝ち'), r.why);
  assert.equal(r.kind, 'child');
  // 全員引き分け・合計 0
  r = W.multiSummary({ multi: true, parentHand: ph, rows: [rows[2], rows[2]], deltas: { parent: D(0, 0, 0, 0) } }, 'おやま', { mode: 'points', unit: 10 });
  assert.equal(r.headline, '全員 引き分け!'); assert.equal(r.pay, 'おやま 合計 ±0点'); assert.equal(r.kind, 'draw');
  // 飲みだけ: 親が飲まないなら支払いの行は空
  r = W.multiSummary({ multi: true, parentHand: ph, rows: [rows[1], rows[1]], deltas: { parent: D(0, 0, 2, 0) } }, 'おやま', { mode: 'drink', drinkUnit: 'sip' });
  assert.equal(r.pay, '');
});

test('複数人の文言: 引き分けは「もう一度」ではなく、記録にも「引き分け」。ルール表に複数人の進め方と卓の人数', () => {
  const ph = HAND('me', 5, '5の目', 1, false);
  const r = W.resultSummary({ winner: 'draw', mult: 0, parentHand: ph, childHand: ph }, { host: 'おやま', child: 'うさ' }, { mode: 'points', unit: 10 }, { again: false });
  assert.equal(r.headline, 'うさ は引き分け'); assert.equal(r.why, '5の目 同士'); assert.equal(r.pay, '点は動かない');
  const side = { dice: [2, 2, 5], hand: { type: 'me', value: 5, label: '5の目' } };
  const h = W.logHtml([{ n: 1, uid: 'u1', name: 'うさ', round: 1, p: side, c: side, w: 'draw', m: 0, pt: 0, dr: 0 }], { settings: { mode: 'points' } });
  assert.ok(h.includes('→ 引き分け') && !h.includes('×') && h.includes('0点'), h);
  const rules = W.rulesHtml({ mode: 'points', unit: 10, table: 3 });
  assert.ok(rules.includes('一度に 3人まで対決') && rules.includes('子が順番に振って') && rules.includes('点は動かない'), rules);
  assert.ok(W.rulesHtml({ mode: 'points', unit: 10, table: 1 }).includes('1人ずつ対決'));
  assert.ok(W.rulesHtml({ mode: 'points', unit: 10 }).includes('一度に 4人まで対決'), '設定の無い部屋は 4人まで');
});
