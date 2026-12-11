import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSummary, lagOf } from '../src/summary.ts';
import { computeKpi } from '../src/kpi.ts';
import { defaultLabels, defaultHints } from '../src/labels.ts';
import type { Customer, Task } from '../src/types.ts';

let seq = 1;
function customer(p: Partial<Customer>): Customer {
  const id = seq++;
  return {
    id, user_id: 1, name: `見込み${id}`, referrer: '', company: '', income: '', age: '', memo: '', next_action: '',
    met_at: null, is_target: 0, target_at: null, approach_planned: 0, approach_at: null, meeting_at: null,
    close_at: null, close2_at: null, archived: 0, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    ...p,
  };
}
function task(p: Partial<Task>): Task {
  return { id: seq++, user_id: 1, title: 'やること', due_date: null, done_at: null, created_at: '2026-11-01T00:00:00Z', ...p };
}

const labels = defaultLabels('insurance');
const hints = defaultHints();
const now = new Date('2026-12-10T03:00:00Z');
const today = '2026-12-10';

function kpiFor(customers: Customer[], targets: Record<string, number>) {
  return computeKpi({ month: '2026-12', today, customers, activities: [], targets, labels, hints, useClose2: true });
}

test('起点を省くと14日前になり、起点以降の変化だけ数える', () => {
  const customers: Customer[] = [
    customer({ name: '新しい人', met_at: '2026-12-05', created_at: '2026-12-05T01:00:00Z', updated_at: '2026-12-05T01:00:00Z' }),
    customer({ name: '古い人', met_at: '2026-11-01' }),
    customer({ name: '最近ターゲット', is_target: 1, target_at: '2026-12-01', updated_at: '2026-12-01T00:00:00Z' }),
    customer({ name: '昔ターゲット', is_target: 1, target_at: '2026-11-01' }),
    customer({ name: 'アプローチ済', approach_at: '2026-12-02', updated_at: '2026-12-02T00:00:00Z' }),
    customer({ name: '商談', meeting_at: '2026-12-03', updated_at: '2026-12-03T00:00:00Z' }),
    customer({ name: '申込', close_at: '2026-12-04', updated_at: '2026-12-04T00:00:00Z' }),
    customer({ name: '古い商談', meeting_at: '2026-11-10' }),
  ];
  const tasks: Task[] = [
    task({ done_at: '2026-12-01T00:00:00Z' }),
    task({ done_at: '2026-11-01T00:00:00Z' }),
    task({ due_date: '2026-12-01' }),
    task({ due_date: '2026-12-20' }),
    task({}),
  ];
  const s = computeSummary({
    customers, activities: [], tasks, since: null, now, today, useClose2: true,
    kpi: kpiFor(customers, { list: 10 }), lastLogin: '2026-12-09T10:00:00Z',
  });
  assert.equal(s.since, '2026-11-26T03:00:00.000Z');
  assert.deepEqual(s.newCustomers, ['新しい人']);
  assert.deepEqual(s.counts, { activity: 0, list: 1, target: 1, approach: 1, meeting: 1, close: 1, close2: 0 });
  assert.equal(s.tasksDone, 1);
  assert.equal(s.tasksOpen, 3);
  assert.equal(s.tasksOverdue, 1);
  assert.equal(s.lastLogin, '2026-12-09T10:00:00Z');
  assert.equal(s.lastUpdate, '2026-12-05T01:00:00Z');
  assert.equal(s.top.length, 1);
  assert.equal(s.top[0].key, 'list');
});

test('止まっている見込み客は途中のステージで14日より前に更新されたもの', () => {
  const customers: Customer[] = [
    customer({ name: '止まったターゲット', is_target: 1, updated_at: '2026-11-20T00:00:00Z' }),
    customer({ name: '最近のターゲット', is_target: 1, updated_at: '2026-12-07T00:00:00Z' }),
    customer({ name: '止まった予定', approach_planned: 1, updated_at: '2026-11-01T00:00:00Z' }),
    customer({ name: '止まったアプローチ済', approach_at: '2026-11-05', updated_at: '2026-11-05T00:00:00Z' }),
    customer({ name: '商談は対象外', meeting_at: '2026-11-05', updated_at: '2026-11-05T00:00:00Z' }),
    customer({ name: 'リストは対象外', updated_at: '2026-10-01T00:00:00Z' }),
    customer({ name: 'アーカイブは対象外', is_target: 1, archived: 1, updated_at: '2026-10-01T00:00:00Z' }),
  ];
  const s = computeSummary({
    customers, activities: [], tasks: [], since: '2026-12-01T00:00:00Z', now, today, useClose2: true,
    kpi: kpiFor(customers, {}), lastLogin: null,
  });
  assert.deepEqual(s.stalled.map((x) => [x.name, x.stage, x.days]), [
    ['止まった予定', 'approach_planned', 39],
    ['止まったアプローチ済', 'approach', 35],
    ['止まったターゲット', 'target', 20],
  ]);
  assert.equal(s.since, '2026-12-01T00:00:00Z');
});

test('lagOf は今やる順1の目安−10段階、全達成なら0', () => {
  const customers: Customer[] = [customer({ met_at: '2026-12-01' })];
  // 目標10で実績1 → level 1、12/10 の目安は 3 → 遅れ 2
  assert.equal(lagOf(kpiFor(customers, { list: 10 })), 2);
  // 目標なし → 0
  assert.equal(lagOf(kpiFor(customers, {})), 0);
  // 達成 → 0
  assert.equal(lagOf(kpiFor(customers, { list: 1 })), 0);
});
