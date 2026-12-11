import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeKpi, countMonth, levelBar } from '../src/kpi.ts';
import { defaultLabels, defaultHints } from '../src/labels.ts';
import type { Activity, Customer } from '../src/types.ts';

let seq = 1;
function customer(p: Partial<Customer>): Customer {
  const id = seq++;
  return {
    id, user_id: 1, name: `見込み${id}`, referrer: '', company: '', income: '', age: '', memo: '', next_action: '',
    met_at: null, is_target: 0, target_at: null, approach_planned: 0, approach_at: null, meeting_at: null,
    close_at: null, close2_at: null, archived: 0, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
    ...p,
  };
}
function activity(date: string): Activity {
  return { id: seq++, user_id: 1, date, label: '飲み会', note: '', created_at: date + 'T00:00:00Z' };
}

// Next View のダッシュボード(2026年12月10日時点)を再現するデータ
function nextViewData() {
  const customers: Customer[] = [
    // 12月に出会った3人。うち1人がターゲット
    customer({ met_at: '2026-12-02', is_target: 1 }),
    customer({ met_at: '2026-12-03' }),
    customer({ met_at: '2026-12-05' }),
    // アプローチ実施が12月の1人(11月に出会っている)
    customer({ met_at: '2026-11-20', is_target: 1, approach_planned: 1, approach_at: '2026-12-08' }),
    // アプローチ予定で未実施の3人
    customer({ met_at: '2026-11-01', approach_planned: 1 }),
    customer({ met_at: '2026-10-15', approach_planned: 1 }),
    customer({ met_at: null, approach_planned: 1 }),
    // 商談が12月の5人
    customer({ met_at: '2026-11-10', meeting_at: '2026-12-01' }),
    customer({ met_at: '2026-11-11', meeting_at: '2026-12-02' }),
    customer({ met_at: '2026-11-12', meeting_at: '2026-12-03' }),
    customer({ met_at: '2026-11-13', meeting_at: '2026-12-04' }),
    customer({ met_at: '2026-11-14', meeting_at: '2026-12-05' }),
    // アーカイブ済みは数えない
    customer({ met_at: '2026-12-09', archived: 1 }),
  ];
  const activities: Activity[] = Array.from({ length: 8 }, (_, i) => activity(`2026-12-0${(i % 9) + 1}`));
  return { customers, activities };
}

const labels = defaultLabels('insurance');
const hints = defaultHints();

test('countMonth が月ごとの件数を数える', () => {
  const { customers, activities } = nextViewData();
  const r = countMonth(customers, activities, '2026-12', true);
  assert.deepEqual(r.counts, { activity: 8, list: 3, target: 1, approach: 1, meeting: 5, close: 0, close2: 0 });
  assert.equal(r.planned, 3);
  assert.equal(r.meetingsFromApproach, 0);
});

test('Next View の12月10日の値を再現する', () => {
  const { customers, activities } = nextViewData();
  const kpi = computeKpi({
    month: '2026-12', today: '2026-12-10', customers, activities,
    targets: { activity: 8, list: 40, target: 15, approach: 9, meeting: 5, close: 3 },
    labels, hints, useClose2: true,
  });
  assert.equal(kpi.isCurrent, true);
  assert.equal(kpi.isPast, false);
  assert.equal(kpi.daysInMonth, 31);
  assert.equal(kpi.elapsed, 10);
  assert.equal(kpi.remaining, 21);
  assert.equal(kpi.guide, 3);

  const row = (k: string) => kpi.rows.find((r) => r.key === k)!;

  const list = row('list');
  assert.equal(list.gap, -37);
  assert.ok(Math.abs(list.rate! - 0.075) < 1e-9);
  assert.equal(list.level, 0);
  assert.equal(list.status, 'red');
  assert.equal(list.order, 1);
  assert.ok(Math.abs(list.perDay! - 37 / 21) < 1e-9);
  assert.match(list.advice, /^【要注意】残り21日で37件、1日1\.8件が必要。最優先で着手。/);

  const target = row('target');
  assert.equal(target.gap, -14);
  assert.equal(target.order, 2);

  const approach = row('approach');
  assert.equal(approach.actual, 1);
  assert.equal(approach.planned, 3);
  assert.equal(approach.actualText, '実施1、予定3');
  assert.equal(approach.gap, -5);
  assert.equal(approach.level, 1);
  assert.equal(approach.status, 'yellow');
  assert.equal(approach.order, 3);
  assert.match(approach.advice, /^【やや遅れ】/);
  assert.match(approach.advice, /予定3件を実施に進める。/);
  assert.match(approach.advice, new RegExp(hints.approach.replace(/[()]/g, '\\$&') + '$'));

  const meeting = row('meeting');
  assert.equal(meeting.status, 'done');
  assert.equal(meeting.order, null);
  assert.match(meeting.advice, /^【達成】/);

  const activityRow = row('activity');
  assert.equal(activityRow.status, 'done');

  const close = row('close');
  assert.equal(close.order, 4);
  assert.equal(close.gap, -3);

  // close2 は目標なし
  assert.equal(row('close2').status, 'none');
  assert.equal(row('close2').order, null);

  assert.match(kpi.headline, /^【最優先】リスト → /);
  assert.match(kpi.headline, /次点：「ターゲット」残り14件/);

  assert.equal(kpi.approach.done, 1);
  assert.equal(kpi.approach.planned, 3);
  assert.equal(kpi.approach.meetings, 0);
  assert.equal(kpi.approach.meetingRate, 0);
});

test('目標がないと達成率も今やる順も出ない', () => {
  const { customers, activities } = nextViewData();
  const kpi = computeKpi({
    month: '2026-12', today: '2026-12-10', customers, activities, targets: {}, labels, hints, useClose2: true,
  });
  for (const r of kpi.rows) {
    assert.equal(r.status, 'none');
    assert.equal(r.order, null);
    assert.equal(r.rate, null);
    assert.equal(r.level, null);
  }
  assert.equal(kpi.headline, '今月の目標はすべて達成しています。来月に向けてリスト作りを続けましょう。');
});

test('過去の月は残り0日・目安10で、未達は【今月終了】になる', () => {
  const { customers, activities } = nextViewData();
  const kpi = computeKpi({
    month: '2026-12', today: '2027-01-05', customers, activities,
    targets: { list: 40, meeting: 5 }, labels, hints, useClose2: true,
  });
  assert.equal(kpi.isPast, true);
  assert.equal(kpi.isCurrent, false);
  assert.equal(kpi.guide, 10);
  assert.equal(kpi.remaining, 0);
  assert.equal(kpi.elapsed, 31);
  const list = kpi.rows.find((r) => r.key === 'list')!;
  assert.equal(list.perDay, null);
  assert.match(list.advice, /^【今月終了】未達37件。来月の計画に反映。/);
});

test('未来の月は経過0日', () => {
  const { customers, activities } = nextViewData();
  const kpi = computeKpi({
    month: '2027-02', today: '2026-12-10', customers, activities, targets: { list: 10 }, labels, hints, useClose2: true,
  });
  assert.equal(kpi.elapsed, 0);
  assert.equal(kpi.guide, 0);
  assert.equal(kpi.remaining, 28);
});

test('アプローチは予定込みで目標に届くと専用の文になる', () => {
  const customers: Customer[] = [
    customer({ approach_at: '2026-12-01' }),
    customer({ approach_at: '2026-12-02' }),
    ...Array.from({ length: 8 }, () => customer({ approach_planned: 1 })),
  ];
  const kpi = computeKpi({
    month: '2026-12', today: '2026-12-10', customers, activities: [], targets: { approach: 9 }, labels, hints, useClose2: true,
  });
  const a = kpi.rows.find((r) => r.key === 'approach')!;
  assert.equal(a.gap, 1);
  assert.equal(a.order, null);
  assert.equal(a.status, 'done');
  assert.match(a.advice, /^【予定込みで目標到達】予定8件を確実に実施する。/);
});

test('2段階目を使わない設定では close2 の行が出ない', () => {
  const kpi = computeKpi({
    month: '2026-12', today: '2026-12-10', customers: [], activities: [], targets: {}, labels, hints, useClose2: false,
  });
  assert.equal(kpi.rows.length, 6);
  assert.ok(!kpi.rows.some((r) => r.key === 'close2'));
});

test('商談化率はアプローチした人のうち商談日がある割合', () => {
  const customers: Customer[] = [
    customer({ approach_at: '2026-12-01', meeting_at: '2026-12-03' }),
    customer({ approach_at: '2026-12-02' }),
  ];
  const kpi = computeKpi({
    month: '2026-12', today: '2026-12-10', customers, activities: [], targets: {}, labels, hints, useClose2: true,
  });
  assert.equal(kpi.approach.meetings, 1);
  assert.equal(kpi.approach.meetingRate, 0.5);
});

test('levelBar は10マスのバー', () => {
  assert.equal(levelBar(2), '■■□□□□□□□□ 2/10');
  assert.equal(levelBar(10), '■■■■■■■■■■ 10/10');
});
