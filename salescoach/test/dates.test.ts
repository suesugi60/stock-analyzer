import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  todayJst, monthOf, daysInMonth, addMonths, parseDateInput, formatMonthJa, formatDateJa, diffDays,
} from '../src/dates.ts';
import { KPI_KEYS, defaultLabels, defaultHints, stageOf, STAGES, stageLabel } from '../src/labels.ts';

test('todayJst は日本時間の日付を返す', () => {
  assert.equal(todayJst(new Date('2026-12-10T16:30:00Z')), '2026-12-11');
  assert.equal(todayJst(new Date('2026-12-10T03:00:00Z')), '2026-12-10');
});

test('月の計算', () => {
  assert.equal(monthOf('2026-12-10'), '2026-12');
  assert.equal(daysInMonth('2026-02'), 28);
  assert.equal(daysInMonth('2028-02'), 29);
  assert.equal(daysInMonth('2026-12'), 31);
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(formatMonthJa('2026-12'), '2026年12月');
  assert.equal(formatDateJa('2026-12-10'), '12/10');
  assert.equal(diffDays('2026-12-01', '2026-12-10'), 9);
});

test('parseDateInput は年なし・全角・区切りの違いを受け付ける', () => {
  const today = '2026-12-10';
  assert.equal(parseDateInput('12/10', today), '2026-12-10');
  assert.equal(parseDateInput('2026/12/10', today), '2026-12-10');
  assert.equal(parseDateInput('2026-12-10', today), '2026-12-10');
  assert.equal(parseDateInput('２０２６/１/５', today), '2026-01-05');
  assert.equal(parseDateInput(' 2026.1.5 ', today), '2026-01-05');
  assert.equal(parseDateInput('2026年1月5日', today), '2026-01-05');
  assert.equal(parseDateInput('', today), null);
  assert.equal(parseDateInput('abc', today), null);
  assert.equal(parseDateInput('2026-13-01', today), null);
  assert.equal(parseDateInput('2026-02-30', today), null);
});

test('業種テンプレートとステージ', () => {
  assert.deepEqual([...KPI_KEYS], ['activity', 'list', 'target', 'approach', 'meeting', 'close', 'close2']);
  assert.equal(defaultLabels('insurance').close, '申込');
  assert.equal(defaultLabels('insurance').close2, '成立');
  assert.equal(defaultLabels('realestate').close, '契約');
  assert.equal(defaultLabels('realestate').close2, '決済');
  assert.equal(defaultLabels('other').close2, '');
  assert.ok(defaultHints().list.length > 0);
  assert.deepEqual([...STAGES], ['close2', 'close', 'meeting', 'approach', 'approach_planned', 'target', 'list']);

  const base = { is_target: 0, approach_planned: 0, approach_at: null, meeting_at: null, close_at: null, close2_at: null };
  assert.equal(stageOf(base, true), 'list');
  assert.equal(stageOf({ ...base, is_target: 1 }, true), 'target');
  assert.equal(stageOf({ ...base, is_target: 1, approach_planned: 1 }, true), 'approach_planned');
  assert.equal(stageOf({ ...base, approach_planned: 1, approach_at: '2026-12-01' }, true), 'approach');
  assert.equal(stageOf({ ...base, meeting_at: '2026-12-01' }, true), 'meeting');
  assert.equal(stageOf({ ...base, close_at: '2026-12-01' }, true), 'close');
  assert.equal(stageOf({ ...base, close_at: '2026-12-01', close2_at: '2026-12-05' }, true), 'close2');
  // 2段階目を使わない設定では close2_at があっても close 止まり
  assert.equal(stageOf({ ...base, close_at: '2026-12-01', close2_at: '2026-12-05' }, false), 'close');

  const labels = defaultLabels('insurance');
  assert.equal(stageLabel(labels, 'approach_planned'), 'アプローチ予定');
  assert.equal(stageLabel(labels, 'approach'), 'アプローチ済');
  assert.equal(stageLabel(labels, 'close'), '申込');
});
