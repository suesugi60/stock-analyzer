// 月次の集計・10段階・今やる順・アドバイス。Next View のダッシュボードと同じ計算を純粋な関数で行う。
import { daysInMonth, monthOf } from './dates.ts';
import { KPI_KEYS, isTargetOrAbove } from './labels.ts';
import type { Activity, Customer, Hints, KpiKey, Labels } from './types.ts';

export type KpiInput = {
  month: string;
  today: string;
  customers: Customer[];
  activities: Activity[];
  targets: Partial<Record<KpiKey, number>>;
  labels: Labels;
  hints: Hints;
  useClose2: boolean;
};

export type KpiStatus = 'done' | 'green' | 'yellow' | 'red' | 'none';

export type KpiRow = {
  key: KpiKey;
  label: string;
  target: number;
  actual: number;
  planned: number;
  actualText: string;
  gap: number;
  rate: number | null;
  level: number | null;
  status: KpiStatus;
  perDay: number | null;
  order: number | null;
  advice: string;
};

export type Kpi = {
  month: string;
  today: string;
  isCurrent: boolean;
  isPast: boolean;
  daysInMonth: number;
  elapsed: number;
  remaining: number;
  guide: number;
  rows: KpiRow[];
  headline: string;
  approach: { done: number; planned: number; meetings: number; meetingRate: number | null };
};

function inMonth(date: string | null, month: string): boolean {
  return Boolean(date && monthOf(date) === month);
}

export function countMonth(customers: Customer[], activities: Activity[], month: string, useClose2: boolean) {
  const counts: Record<KpiKey, number> = { activity: 0, list: 0, target: 0, approach: 0, meeting: 0, close: 0, close2: 0 };
  let planned = 0;
  let meetingsFromApproach = 0;
  for (const a of activities) if (inMonth(a.date, month)) counts.activity++;
  for (const c of customers) {
    if (c.archived) continue;
    if (inMonth(c.met_at, month)) {
      counts.list++;
      if (isTargetOrAbove(c)) counts.target++;
    }
    if (inMonth(c.approach_at, month)) {
      counts.approach++;
      if (c.meeting_at) meetingsFromApproach++;
    }
    if (c.approach_planned && !c.approach_at) planned++;
    if (inMonth(c.meeting_at, month)) counts.meeting++;
    if (inMonth(c.close_at, month)) counts.close++;
    if (useClose2 && inMonth(c.close2_at, month)) counts.close2++;
  }
  return { counts, planned, meetingsFromApproach };
}

export function levelBar(level: number): string {
  return '■'.repeat(level) + '□'.repeat(10 - level) + ` ${level}/10`;
}

// 1日あたりの件数の表示(小数1桁、末尾の .0 は付けない)
export function fmtPerDay(x: number): string {
  return String(Math.round(x * 10) / 10);
}

export function computeKpi(input: KpiInput): Kpi {
  const { month, today, labels, hints, useClose2 } = input;
  const dim = daysInMonth(month);
  const todayMonth = monthOf(today);
  const isCurrent = todayMonth === month;
  const isPast = month < todayMonth;
  const elapsed = isCurrent ? Number(today.slice(8, 10)) : isPast ? dim : 0;
  const remaining = dim - elapsed;
  const guide = Math.floor((elapsed / dim) * 10);

  const { counts, planned, meetingsFromApproach } = countMonth(input.customers, input.activities, month, useClose2);
  const keys = KPI_KEYS.filter((k) => useClose2 || k !== 'close2');

  const rows: KpiRow[] = keys.map((key) => {
    const target = Math.max(0, Math.floor(input.targets[key] ?? 0));
    const actual = counts[key];
    const isApproach = key === 'approach';
    const plannedN = isApproach ? planned : 0;
    const gap = (isApproach ? actual + plannedN : actual) - target;
    const actualText = isApproach ? `実施${actual}、予定${plannedN}` : String(actual);
    if (target <= 0) {
      return { key, label: labels[key], target, actual, planned: plannedN, actualText, gap, rate: null, level: null, status: 'none', perDay: null, order: null, advice: '' };
    }
    const rate = actual / target;
    const level = Math.min(10, Math.floor(rate * 10));
    const need = Math.max(-gap, 0);
    const perDay = remaining > 0 ? need / remaining : null;
    let status: KpiStatus;
    if (gap >= 0) status = 'done';
    else if (level >= guide) status = 'green';
    else if (level >= guide - 2) status = 'yellow';
    else status = 'red';

    let advice: string;
    if (gap >= 0) {
      advice = isApproach && actual < target
        ? `【予定込みで目標到達】予定${plannedN}件を確実に実施する。`
        : '【達成】目標クリア。維持しつつ次の項目へ。';
    } else if (isPast) {
      advice = `【今月終了】未達${need}件。来月の計画に反映。`;
    } else {
      const x = perDay === null ? String(need) : fmtPerDay(perDay);
      if (status === 'green') advice = `【順調】1日${x}件を維持(残り${need}件)。`;
      else if (status === 'yellow') advice = `【やや遅れ】今日から1日${x}件に上げる(残り${need}件)。`;
      else advice = `【要注意】残り${remaining}日で${need}件、1日${x}件が必要。最優先で着手。`;
      if (isApproach && plannedN > 0) advice += `予定${plannedN}件を実施に進める。`;
    }
    if (hints[key]) advice += hints[key];
    return { key, label: labels[key], target, actual, planned: plannedN, actualText, gap, rate, level, status, perDay, order: null, advice };
  });

  let order = 0;
  for (const r of rows) {
    if (r.target > 0 && r.gap < 0) r.order = ++order;
  }

  const first = rows.find((r) => r.order === 1);
  const second = rows.find((r) => r.order === 2);
  let headline: string;
  if (!first) {
    headline = '今月の目標はすべて達成しています。来月に向けてリスト作りを続けましょう。';
  } else {
    headline = `【最優先】${first.label} → ${first.advice}`;
    if (second) headline += ` 次点：「${second.label}」残り${-second.gap}件`;
  }

  const done = counts.approach;
  return {
    month, today, isCurrent, isPast, daysInMonth: dim, elapsed, remaining, guide, rows, headline,
    approach: { done, planned, meetings: meetingsFromApproach, meetingRate: done > 0 ? meetingsFromApproach / done : null },
  };
}
