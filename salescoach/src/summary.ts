// コンサル用の自動要約。「前回の確認からの変化」と「止まっている見込み客」を純粋な関数で求める。
import { diffDays } from './dates.ts';
import { stageOf } from './labels.ts';
import type { Kpi, KpiRow } from './kpi.ts';
import type { Activity, Customer, KpiKey, Stage, Task } from './types.ts';

export type Summary = {
  since: string;
  newCustomers: string[];
  counts: Record<KpiKey, number>;
  tasksDone: number;
  tasksOpen: number;
  tasksOverdue: number;
  stalled: { id: number; name: string; stage: Stage; days: number }[];
  top: KpiRow[];
  lastLogin: string | null;
  lastUpdate: string | null;
};

const DEFAULT_SINCE_DAYS = 14;
const STALL_DAYS = 14;
const STALL_STAGES: Stage[] = ['target', 'approach_planned', 'approach'];

// 日付(YYYY-MM-DD)が起点(ISO 日時)以降か。日付は日本時間の1日として比べる
function dateSince(date: string | null, sinceDate: string): boolean {
  return Boolean(date && date >= sinceDate);
}

export function computeSummary(args: {
  customers: Customer[];
  activities: Activity[];
  tasks: Task[];
  since: string | null;
  now: Date;
  today: string;
  useClose2: boolean;
  kpi: Kpi;
  lastLogin: string | null;
}): Summary {
  const { customers, activities, tasks, now, today, useClose2, kpi, lastLogin } = args;
  const since = args.since ?? new Date(now.getTime() - DEFAULT_SINCE_DAYS * 86400000).toISOString();
  // 日付欄との比較用(起点の日本時間の日付)
  const sinceDate = new Date(Date.parse(since) + 9 * 3600 * 1000).toISOString().slice(0, 10);

  const counts: Record<KpiKey, number> = { activity: 0, list: 0, target: 0, approach: 0, meeting: 0, close: 0, close2: 0 };
  const newCustomers: string[] = [];
  const stalled: Summary['stalled'] = [];
  let lastUpdate: string | null = null;

  for (const a of activities) if (dateSince(a.date, sinceDate)) counts.activity++;

  for (const c of customers) {
    if (c.archived) continue;
    if (!lastUpdate || c.updated_at > lastUpdate) lastUpdate = c.updated_at;
    if (dateSince(c.met_at, sinceDate) || c.created_at >= since) {
      counts.list++;
      newCustomers.push(c.name);
    }
    if (c.is_target && dateSince(c.target_at, sinceDate)) counts.target++;
    if (dateSince(c.approach_at, sinceDate)) counts.approach++;
    if (dateSince(c.meeting_at, sinceDate)) counts.meeting++;
    if (dateSince(c.close_at, sinceDate)) counts.close++;
    if (useClose2 && dateSince(c.close2_at, sinceDate)) counts.close2++;

    const stage = stageOf(c, useClose2);
    if (STALL_STAGES.includes(stage)) {
      const days = Math.floor((now.getTime() - Date.parse(c.updated_at)) / 86400000);
      if (days > STALL_DAYS) stalled.push({ id: c.id, name: c.name, stage, days });
    }
  }
  stalled.sort((a, b) => b.days - a.days);

  let tasksDone = 0;
  let tasksOpen = 0;
  let tasksOverdue = 0;
  for (const t of tasks) {
    if (t.done_at) {
      if (t.done_at >= since) tasksDone++;
    } else {
      tasksOpen++;
      if (t.due_date && diffDays(t.due_date, today) > 0) tasksOverdue++;
    }
  }

  const top = kpi.rows.filter((r) => r.order !== null).sort((a, b) => a.order! - b.order!).slice(0, 3);

  return { since, newCustomers, counts, tasksDone, tasksOpen, tasksOverdue, stalled: stalled.slice(0, 10), top, lastLogin, lastUpdate };
}

// 「遅れ」= 今やる順1の項目の(目安 − 10段階)。全達成や目標なしなら 0
export function lagOf(kpi: Kpi): number {
  const first = kpi.rows.find((r) => r.order === 1);
  if (!first || first.level === null) return 0;
  return Math.max(0, kpi.guide - first.level);
}
