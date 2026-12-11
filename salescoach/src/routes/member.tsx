// 営業マンの画面。役割の確認は app.tsx のミドルウェアで済んでいる。
import { Hono } from 'hono';
import type { AppEnv } from '../app.tsx';
import { hashPassword, verifyPassword } from '../auth.ts';
import { addMonths, monthOf } from '../dates.ts';
import { INDUSTRIES, KPI_KEYS, defaultLabels, hintsOf, labelsOf, stageOf } from '../labels.ts';
import type { Customer, Hints, Industry, KpiKey, Labels, NewCustomer, Stage, User } from '../types.ts';
import { clock, formOf, idParam, redirect, type Ctx, type Form } from '../web.ts';
import { computeKpi, type Kpi } from '../kpi.ts';
import { CustomerDetailPage, CustomerList, CustomerNewPage, type CustomerValues } from '../views/customers.tsx';
import { DashboardPage } from '../views/dashboard.tsx';
import { ActivitiesPage, SettingsPage, TargetsPage, TasksPage } from '../views/member.tsx';
import { csvResponse, importHandler, importPage } from './admin.tsx';
import { login, passwordProblem } from './auth.tsx';

export const memberRoutes = new Hono<AppEnv>();

const PAGE_SIZE = 100;

function settingsOf(user: User): { labels: Labels; useClose2: boolean } {
  return { labels: labelsOf(user), useClose2: Boolean(user.use_close2) };
}

// ?month=YYYY-MM。無効なら今月
export function monthParam(c: Ctx, today: string, raw = c.req.query('month')): string {
  return raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : monthOf(today);
}

const TEXT_FIELDS = ['name', 'referrer', 'company', 'income', 'age', 'next_action'] as const;

// フォームから見込み客を読む。問題があれば error に文言、values には入力をそのまま返す(再表示用)
function readCustomer(f: Form, today: string, labels: Labels): { data: NewCustomer | null; error: string | null; values: CustomerValues } {
  const values: CustomerValues = {};
  for (const k of TEXT_FIELDS) values[k] = f.str(k);
  values.memo = f.text('memo');
  values.is_target = f.flag('is_target');
  values.approach_planned = f.flag('approach_planned');
  const dateFields: [keyof NewCustomer, string][] = [
    ['met_at', '出会った日'], ['approach_at', `${labels.approach}日`], ['meeting_at', `${labels.meeting}日`],
    ['close_at', `${labels.close}日`], ['close2_at', `${labels.close2}日`],
  ];
  let error: string | null = null;
  const dates: Partial<Record<keyof NewCustomer, string | null>> = {};
  for (const [k, label] of dateFields) {
    values[k] = f.str(k);
    const d = f.date(k, today);
    if (d === undefined) { error ??= `${label}「${f.str(k)}」が日付として読めません。2026-12-10 や 12/10 のように入れてください。`; continue; }
    dates[k] = d;
  }
  if (!String(values.name)) error = '名前を入れてください。';
  if (error) return { data: null, error, values };
  return {
    data: {
      name: f.str('name'), referrer: f.str('referrer'), company: f.str('company'), income: f.str('income'), age: f.str('age'),
      memo: f.text('memo'), next_action: f.str('next_action'),
      met_at: dates.met_at ?? null, is_target: f.flag('is_target'), approach_planned: f.flag('approach_planned'),
      approach_at: dates.approach_at ?? null, meeting_at: dates.meeting_at ?? null, close_at: dates.close_at ?? null, close2_at: dates.close2_at ?? null,
    },
    error: null,
    values,
  };
}

function valuesOf(c: Customer): CustomerValues {
  return { ...c };
}

// 自分の見込み客。無ければ null(他人のものも null)
function ownCustomer(c: Ctx): Customer | null {
  const id = idParam(c);
  if (!id) return null;
  return c.get('data').customerById(c.get('user')!.id, id);
}

// ---------- ダッシュボード ----------

// その人の、その月の集計(コンサルの詳細画面からも使う)
export function kpiFor(c: Ctx, user: User, month: string, today: string): Kpi {
  const data = c.get('data');
  const { labels, useClose2 } = settingsOf(user);
  return computeKpi({
    month, today, customers: data.allCustomers(user.id), activities: data.allActivities(user.id),
    targets: data.targetsFor(user.id, month), labels, hints: hintsOf(user), useClose2,
  });
}

memberRoutes.get('/', (c) => {
  const user = c.get('user')!;
  const { today } = clock(c);
  const month = monthParam(c, today);
  const kpi = kpiFor(c, user, month, today);
  return c.html(<DashboardPage user={user} flash={c.get('flash')} kpi={kpi} tasks={c.get('data').openTasks(user.id)} today={today} approachLabel={labelsOf(user).approach} />);
});

// ---------- 見込み客 ----------

memberRoutes.get('/customers', (c) => {
  const user = c.get('user')!;
  const { labels, useClose2 } = settingsOf(user);
  const q = (c.req.query('q') ?? '').trim();
  const stage = c.req.query('stage') ?? '';
  const sort = c.req.query('sort') ?? 'updated';
  const archived = c.req.query('archived') === '1';
  const page = Math.max(1, Number(c.req.query('page')) || 1);

  let list = c.get('data').allCustomers(user.id, true).filter((x) => Boolean(x.archived) === archived);
  if (q) {
    const needle = q.toLowerCase();
    list = list.filter((x) => [x.name, x.referrer, x.company].some((v) => v.toLowerCase().includes(needle)));
  }
  if (stage) list = list.filter((x) => stageOf(x, useClose2) === (stage as Stage));
  if (sort === 'met') list.sort((a, b) => (b.met_at ?? '').localeCompare(a.met_at ?? ''));
  else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const cur = Math.min(page, pages);
  const customers = list.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE);
  return c.html(<CustomerList user={user} flash={c.get('flash')} customers={customers} total={total} page={cur} pages={pages}
    q={q} stage={stage} sort={sort} archived={archived} labels={labels} useClose2={useClose2} />);
});

memberRoutes.get('/customers/new', (c) => {
  const user = c.get('user')!;
  const { labels, useClose2 } = settingsOf(user);
  return c.html(<CustomerNewPage user={user} flash={c.get('flash')} values={{ met_at: clock(c).today }} labels={labels} useClose2={useClose2} />);
});

// /customers/:id より前に登録する(export.csv を id と取らないように)
memberRoutes.get('/customers/export.csv', (c) => csvResponse(c, c.get('user')!));
memberRoutes.get('/customers/import', (c) => importPage(c, c.get('user')!, '/customers/import', '/customers'));
memberRoutes.post('/customers/import', (c) => importHandler(c, c.get('user')!, '/customers/import', '/customers'));

memberRoutes.post('/customers', async (c) => {
  const user = c.get('user')!;
  const { labels, useClose2 } = settingsOf(user);
  const { today, nowIso } = clock(c);
  const r = readCustomer(await formOf(c), today, labels);
  if (!r.data) return c.html(<CustomerNewPage user={user} flash={null} values={r.values} labels={labels} useClose2={useClose2} error={r.error} />, 400);
  const id = c.get('data').createCustomer(user.id, r.data, today, nowIso);
  return redirect(c, `/customers/${id}`, '登録しました。');
});

memberRoutes.get('/customers/:id', (c) => {
  const user = c.get('user')!;
  const customer = ownCustomer(c);
  if (!customer) return c.notFound();
  const { labels, useClose2 } = settingsOf(user);
  return c.html(<CustomerDetailPage user={user} flash={c.get('flash')} customer={customer} values={valuesOf(customer)} labels={labels} useClose2={useClose2} today={clock(c).today} />);
});

memberRoutes.post('/customers/:id', async (c) => {
  const user = c.get('user')!;
  const customer = ownCustomer(c);
  if (!customer) return c.notFound();
  const { labels, useClose2 } = settingsOf(user);
  const { today, nowIso } = clock(c);
  const r = readCustomer(await formOf(c), today, labels);
  if (!r.data) {
    return c.html(<CustomerDetailPage user={user} flash={null} customer={customer} values={r.values} labels={labels} useClose2={useClose2} today={today} error={r.error} />, 400);
  }
  c.get('data').updateCustomer(user.id, customer.id, r.data, today, nowIso);
  return redirect(c, `/customers/${customer.id}`, '保存しました。');
});

memberRoutes.post('/customers/:id/quick', async (c) => {
  const user = c.get('user')!;
  const customer = ownCustomer(c);
  if (!customer) return c.notFound();
  const { labels } = settingsOf(user);
  const { today, nowIso } = clock(c);
  const f = await formOf(c);
  const picked = f.date('date', today);
  const date = picked === undefined || picked === null ? today : picked;
  const action = f.str('action');
  const patch: Partial<NewCustomer> = {};
  let message = '更新しました。';
  switch (action) {
    case 'target': patch.is_target = 1; message = `${labels.target}にしました。`; break;
    case 'plan': patch.approach_planned = 1; message = `${labels.approach}予定にしました。`; break;
    case 'unplan': patch.approach_planned = 0; message = `${labels.approach}予定を外しました。`; break;
    case 'approach': patch.approach_at = date; message = `${labels.approach}日を ${date} にしました。`; break;
    case 'meeting': patch.meeting_at = date; message = `${labels.meeting}日を ${date} にしました。`; break;
    case 'close': patch.close_at = date; message = `${labels.close}日を ${date} にしました。`; break;
    case 'close2': patch.close2_at = date; message = `${labels.close2}日を ${date} にしました。`; break;
    default: return redirect(c, `/customers/${customer.id}`);
  }
  c.get('data').updateCustomer(user.id, customer.id, patch, today, nowIso);
  return redirect(c, `/customers/${customer.id}`, message);
});

memberRoutes.post('/customers/:id/archive', async (c) => {
  const user = c.get('user')!;
  const customer = ownCustomer(c);
  if (!customer) return c.notFound();
  const f = await formOf(c);
  const archived = f.str('archived') === '1';
  c.get('data').archiveCustomer(user.id, customer.id, archived, clock(c).nowIso);
  return archived
    ? redirect(c, '/customers', `${customer.name} をアーカイブしました。`)
    : redirect(c, `/customers/${customer.id}`, 'アーカイブを解除しました。');
});

// ---------- 活動 ----------

memberRoutes.get('/activities', (c) => {
  const user = c.get('user')!;
  const { today } = clock(c);
  const month = monthParam(c, today);
  const activities = c.get('data').listActivities(user.id, month);
  return c.html(<ActivitiesPage user={user} flash={c.get('flash')} month={month} activities={activities} today={today} labels={labelsOf(user)} />);
});

memberRoutes.post('/activities', async (c) => {
  const user = c.get('user')!;
  const { today, nowIso } = clock(c);
  const f = await formOf(c);
  const date = f.date('date', today);
  if (!date) {
    const month = monthOf(today);
    return c.html(<ActivitiesPage user={user} flash={null} month={month} activities={c.get('data').listActivities(user.id, month)} today={today}
      labels={labelsOf(user)} error="日付を入れてください。" />, 400);
  }
  c.get('data').createActivity(user.id, { date, label: f.str('label'), note: f.str('note') }, nowIso);
  return redirect(c, `/activities?month=${monthOf(date)}`, '記録しました。');
});

memberRoutes.post('/activities/:id/delete', async (c) => {
  const user = c.get('user')!;
  const id = idParam(c);
  const f = await formOf(c);
  if (id) c.get('data').deleteActivity(user.id, id);
  return redirect(c, `/activities?month=${monthParam(c, clock(c).today, f.str('month'))}`, '削除しました。');
});

// ---------- 次回までにやること ----------

memberRoutes.get('/tasks', (c) => {
  const user = c.get('user')!;
  return c.html(<TasksPage user={user} flash={c.get('flash')} tasks={c.get('data').listTasks(user.id)} today={clock(c).today} />);
});

memberRoutes.post('/tasks', async (c) => {
  const user = c.get('user')!;
  const { today, nowIso } = clock(c);
  const f = await formOf(c);
  const title = f.str('title');
  const due = f.date('due_date', today);
  const error = !title ? 'やることを入れてください。' : due === undefined ? `期限「${f.str('due_date')}」が日付として読めません。` : null;
  if (error) return c.html(<TasksPage user={user} flash={null} tasks={c.get('data').listTasks(user.id)} today={today} error={error} />, 400);
  c.get('data').createTask(user.id, { title, due_date: due ?? null }, nowIso);
  return redirect(c, '/tasks', '追加しました。');
});

memberRoutes.post('/tasks/:id/toggle', (c) => {
  const id = idParam(c);
  if (id) c.get('data').toggleTask(c.get('user')!.id, id, clock(c).nowIso);
  return redirect(c, '/tasks');
});

memberRoutes.post('/tasks/:id/delete', (c) => {
  const id = idParam(c);
  if (id) c.get('data').deleteTask(c.get('user')!.id, id);
  return redirect(c, '/tasks', '削除しました。');
});

// ---------- 月の目標 ----------

memberRoutes.get('/targets', (c) => {
  const user = c.get('user')!;
  const { labels, useClose2 } = settingsOf(user);
  const month = monthParam(c, clock(c).today);
  const data = c.get('data');
  const hasPrev = Object.keys(data.targetsFor(user.id, addMonths(month, -1))).length > 0;
  return c.html(<TargetsPage user={user} flash={c.get('flash')} month={month} values={data.targetsFor(user.id, month)} hasPrev={hasPrev} labels={labels} useClose2={useClose2} />);
});

memberRoutes.post('/targets', async (c) => {
  const user = c.get('user')!;
  const f = await formOf(c);
  const month = monthParam(c, clock(c).today, f.str('month'));
  const values: Partial<Record<KpiKey, number>> = {};
  for (const k of KPI_KEYS) {
    const v = f.int(`t_${k}`);
    if (v !== null && v > 0) values[k] = v;
  }
  c.get('data').saveTargets(user.id, month, values);
  return redirect(c, `/targets?month=${month}`, '保存しました。');
});

memberRoutes.post('/targets/copy', async (c) => {
  const user = c.get('user')!;
  const f = await formOf(c);
  const month = monthParam(c, clock(c).today, f.str('month'));
  const data = c.get('data');
  const prev = data.targetsFor(user.id, addMonths(month, -1));
  if (Object.keys(prev).length === 0) return redirect(c, `/targets?month=${month}`, '前月の目標がありません。');
  data.saveTargets(user.id, month, prev);
  return redirect(c, `/targets?month=${month}`, '前月の目標をコピーしました。');
});

// ---------- 設定 ----------

memberRoutes.get('/settings', (c) => {
  const user = c.get('user')!;
  const { labels, useClose2 } = settingsOf(user);
  return c.html(<SettingsPage user={user} flash={c.get('flash')} labels={labels} hints={hintsOf(user)} useClose2={useClose2} />);
});

memberRoutes.post('/settings', async (c) => {
  const user = c.get('user')!;
  const f = await formOf(c);
  const name = f.str('name');
  const industryRaw = f.str('industry');
  const industry: Industry = INDUSTRIES.some((i) => i.key === industryRaw) ? (industryRaw as Industry) : user.industry;
  if (!name) {
    const { labels, useClose2 } = settingsOf(user);
    return c.html(<SettingsPage user={user} flash={null} labels={labels} hints={hintsOf(user)} useClose2={useClose2} error="名前を入れてください。" />, 400);
  }
  // 業種が変わったときはラベルをテンプレートに戻す
  const labels: Labels = defaultLabels(industry);
  if (industry === user.industry) {
    for (const k of KPI_KEYS) {
      const v = f.str(`label_${k}`);
      if (v) labels[k] = v;
    }
  }
  const hints = {} as Hints;
  for (const k of KPI_KEYS) hints[k] = f.text(`hint_${k}`);
  c.get('users').updateUser(user.id, {
    name, industry, labels_json: JSON.stringify(labels), hints_json: JSON.stringify(hints),
    // 2段階目は名前があるときだけ使える(「その他」に変えた直後は名前が空なので自動で外れる)
    use_close2: f.flag('use_close2') && labels.close2 ? 1 : 0,
  });
  return redirect(c, '/settings', industry !== user.industry ? '保存しました。業種に合わせてステージの名前を初期値に戻しました。' : '保存しました。');
});

memberRoutes.post('/settings/password', async (c) => {
  const user = c.get('user')!;
  const f = await formOf(c);
  const { labels, useClose2 } = settingsOf(user);
  const fail = (msg: string) => c.html(<SettingsPage user={user} flash={null} labels={labels} hints={hintsOf(user)} useClose2={useClose2} passwordError={msg} />, 400);
  if (!(await verifyPassword(f.str('current'), user.password_hash))) return fail('今のパスワードが違います。');
  const problem = passwordProblem(f.str('password'), f.str('confirm'));
  if (problem) return fail(problem);
  const users = c.get('users');
  users.updateUser(user.id, { password_hash: await hashPassword(f.str('password')) });
  // 他の端末のログインは切り、この端末は入り直す
  users.deleteSessionsOf(user.id);
  await login(c, users.userById(user.id)!);
  return redirect(c, '/settings', 'パスワードを変えました。');
});
