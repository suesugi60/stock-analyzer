// customers, activities, targets, tasks, reviews の読み書き。すべて user_id を条件に含める(他人のデータに触れない)。
import { KPI_KEYS } from '../labels.ts';
import type { Store } from '../store.ts';
import type { Activity, Customer, KpiKey, NewCustomer, Task } from '../types.ts';

const CUSTOMER_FIELDS: (keyof NewCustomer)[] = [
  'name', 'referrer', 'company', 'income', 'age', 'memo', 'next_action',
  'met_at', 'is_target', 'approach_planned', 'approach_at', 'meeting_at', 'close_at', 'close2_at',
];

export class DataRepo {
  constructor(private readonly db: Store) {}

  // --- customers ---

  allCustomers(userId: number, includeArchived = false): Customer[] {
    return includeArchived
      ? this.db.all<Customer>('SELECT * FROM customers WHERE user_id = ? ORDER BY updated_at DESC', userId)
      : this.db.all<Customer>('SELECT * FROM customers WHERE user_id = ? AND archived = 0 ORDER BY updated_at DESC', userId);
  }

  customerById(userId: number, id: number): Customer | null {
    return this.db.one<Customer>('SELECT * FROM customers WHERE user_id = ? AND id = ?', userId, id);
  }

  countCustomers(userId: number): number {
    return Number(this.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM customers WHERE user_id = ? AND archived = 0', userId)!.n);
  }

  createCustomer(userId: number, c: NewCustomer, today: string, nowIso: string): number {
    const targetAt = c.is_target ? today : null;
    this.db.run(
      `INSERT INTO customers (user_id, ${CUSTOMER_FIELDS.join(', ')}, target_at, created_at, updated_at)
       VALUES (?, ${CUSTOMER_FIELDS.map(() => '?').join(', ')}, ?, ?, ?)`,
      userId, ...CUSTOMER_FIELDS.map((k) => c[k] as string | number | null), targetAt, nowIso, nowIso,
    );
    return this.db.lastId();
  }

  createCustomers(userId: number, list: NewCustomer[], today: string, nowIso: string): number {
    return this.db.atomic(() => {
      let n = 0;
      for (const c of list) { this.createCustomer(userId, c, today, nowIso); n++; }
      return n;
    });
  }

  updateCustomer(userId: number, id: number, c: Partial<NewCustomer>, today: string, nowIso: string): boolean {
    const current = this.customerById(userId, id);
    if (!current) return false;
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    for (const k of CUSTOMER_FIELDS) {
      if (c[k] !== undefined) { sets.push(`${k} = ?`); args.push(c[k] as string | number | null); }
    }
    if (c.is_target && !current.target_at) { sets.push('target_at = ?'); args.push(today); }
    sets.push('updated_at = ?');
    args.push(nowIso);
    this.db.run(`UPDATE customers SET ${sets.join(', ')} WHERE user_id = ? AND id = ?`, ...args, userId, id);
    return true;
  }

  archiveCustomer(userId: number, id: number, archived: boolean, nowIso: string): void {
    this.db.run('UPDATE customers SET archived = ?, updated_at = ? WHERE user_id = ? AND id = ?', archived ? 1 : 0, nowIso, userId, id);
  }

  deleteCustomer(userId: number, id: number): void {
    this.db.run('DELETE FROM customers WHERE user_id = ? AND id = ?', userId, id);
  }

  lastCustomerUpdate(userId: number): string | null {
    const row = this.db.one<{ t: string | null }>('SELECT MAX(updated_at) AS t FROM customers WHERE user_id = ?', userId);
    return row?.t ?? null;
  }

  // --- activities ---

  allActivities(userId: number): Activity[] {
    return this.db.all<Activity>('SELECT * FROM activities WHERE user_id = ? ORDER BY date DESC, id DESC', userId);
  }

  listActivities(userId: number, month: string): Activity[] {
    return this.db.all<Activity>("SELECT * FROM activities WHERE user_id = ? AND substr(date, 1, 7) = ? ORDER BY date DESC, id DESC", userId, month);
  }

  createActivity(userId: number, a: { date: string; label: string; note: string }, nowIso: string): number {
    this.db.run('INSERT INTO activities (user_id, date, label, note, created_at) VALUES (?, ?, ?, ?, ?)', userId, a.date, a.label, a.note, nowIso);
    return this.db.lastId();
  }

  deleteActivity(userId: number, id: number): void {
    this.db.run('DELETE FROM activities WHERE user_id = ? AND id = ?', userId, id);
  }

  // --- targets ---

  targetsFor(userId: number, month: string): Partial<Record<KpiKey, number>> {
    const rows = this.db.all<{ key: KpiKey; value: number }>('SELECT key, value FROM targets WHERE user_id = ? AND month = ?', userId, month);
    const out: Partial<Record<KpiKey, number>> = {};
    for (const r of rows) out[r.key] = Number(r.value);
    return out;
  }

  // 月ごとに目標が入っている月の一覧(新しい順)
  targetMonths(userId: number): string[] {
    return this.db.all<{ month: string }>('SELECT DISTINCT month FROM targets WHERE user_id = ? ORDER BY month DESC', userId).map((r) => r.month);
  }

  saveTargets(userId: number, month: string, values: Partial<Record<KpiKey, number>>): void {
    this.db.atomic(() => {
      for (const k of KPI_KEYS) {
        const v = values[k];
        if (v === undefined || !Number.isFinite(v) || v <= 0) {
          this.db.run('DELETE FROM targets WHERE user_id = ? AND month = ? AND key = ?', userId, month, k);
        } else {
          this.db.run('INSERT OR REPLACE INTO targets (user_id, month, key, value) VALUES (?, ?, ?, ?)', userId, month, k, Math.floor(v));
        }
      }
    });
  }

  // --- tasks ---

  listTasks(userId: number): Task[] {
    return this.db.all<Task>(
      'SELECT * FROM tasks WHERE user_id = ? ORDER BY (done_at IS NOT NULL), (due_date IS NULL), due_date, id',
      userId,
    );
  }

  openTasks(userId: number): Task[] {
    return this.db.all<Task>('SELECT * FROM tasks WHERE user_id = ? AND done_at IS NULL ORDER BY (due_date IS NULL), due_date, id', userId);
  }

  createTask(userId: number, t: { title: string; due_date: string | null }, nowIso: string): number {
    this.db.run('INSERT INTO tasks (user_id, title, due_date, created_at) VALUES (?, ?, ?, ?)', userId, t.title, t.due_date, nowIso);
    return this.db.lastId();
  }

  toggleTask(userId: number, id: number, nowIso: string): void {
    const t = this.db.one<Task>('SELECT * FROM tasks WHERE user_id = ? AND id = ?', userId, id);
    if (!t) return;
    this.db.run('UPDATE tasks SET done_at = ? WHERE user_id = ? AND id = ?', t.done_at ? null : nowIso, userId, id);
  }

  deleteTask(userId: number, id: number): void {
    this.db.run('DELETE FROM tasks WHERE user_id = ? AND id = ?', userId, id);
  }

  // --- reviews ---

  lastReview(memberId: number): string | null {
    const row = this.db.one<{ t: string | null }>('SELECT MAX(reviewed_at) AS t FROM reviews WHERE member_id = ?', memberId);
    return row?.t ?? null;
  }

  addReview(consultantId: number, memberId: number, nowIso: string): void {
    this.db.run('INSERT INTO reviews (consultant_id, member_id, reviewed_at) VALUES (?, ?, ?)', consultantId, memberId, nowIso);
  }
}
