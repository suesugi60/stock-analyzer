// コンサルの画面(/admin 配下)。役割の確認は app.tsx のミドルウェアで済んでいる。
import { Hono } from 'hono';
import type { AppEnv } from '../app.tsx';
import { INVITE_DAYS, randomToken, sha256Hex } from '../auth.ts';
import { csvToCustomers, customersToCsv } from '../csv.ts';
import { labelsOf } from '../labels.ts';
import { computeSummary, lagOf } from '../summary.ts';
import type { Role, User } from '../types.ts';
import { clock, formOf, idParam, isEmail, originOf, redirect, type Ctx } from '../web.ts';
import { InvitesPage, MembersPage, type MemberRow } from '../views/admin.tsx';
import { MemberDetailPage } from '../views/admin-member.tsx';
import { ImportPage, type ImportPreview } from '../views/import.tsx';
import { kpiFor, monthParam } from './member.tsx';

export const adminRoutes = new Hono<AppEnv>();

// --- 営業マン一覧 ---

adminRoutes.get('/', (c) => {
  const { today } = clock(c);
  const month = monthParam(c, today);
  const data = c.get('data');
  const rows: MemberRow[] = c.get('users').listMembers().map((member) => {
    const kpi = kpiFor(c, member, month, today);
    return {
      member, kpi, lag: lagOf(kpi), first: kpi.rows.find((r) => r.order === 1) ?? null,
      lastUpdate: data.lastCustomerUpdate(member.id), lastReview: data.lastReview(member.id), openTasks: data.openTasks(member.id).length,
    };
  });
  rows.sort((a, b) => (b.lag - a.lag) || (a.lastUpdate ?? '').localeCompare(b.lastUpdate ?? ''));
  return c.html(<MembersPage user={c.get('user')!} flash={c.get('flash')} rows={rows} month={month} />);
});

// --- 営業マンの詳細 ---

function memberOf(c: Ctx): User | null {
  const id = idParam(c);
  if (!id) return null;
  const u = c.get('users').userById(id);
  return u && u.role === 'member' ? u : null;
}

function renderMember(c: Ctx, member: User, extra: { resetLink?: string | null; flash?: string | null } = {}) {
  const { now, today } = clock(c);
  const data = c.get('data');
  const month = monthParam(c, today);
  const kpi = kpiFor(c, member, month, today);
  const customers = data.allCustomers(member.id);
  const tasks = data.listTasks(member.id);
  const lastReview = data.lastReview(member.id);
  const useClose2 = Boolean(member.use_close2);
  const summary = computeSummary({
    customers, activities: data.allActivities(member.id), tasks, since: lastReview, now, today, useClose2, kpi, lastLogin: member.last_login_at,
  });
  return c.html(<MemberDetailPage user={c.get('user')!} flash={extra.flash ?? c.get('flash')} member={member} kpi={kpi} summary={summary} tasks={tasks}
    customers={customers} labels={labelsOf(member)} useClose2={useClose2} today={today} lastReview={lastReview} resetLink={extra.resetLink} />);
}

adminRoutes.get('/members/:id', (c) => {
  const member = memberOf(c);
  if (!member) return c.notFound();
  return renderMember(c, member);
});

adminRoutes.post('/members/:id/reviewed', (c) => {
  const member = memberOf(c);
  if (!member) return c.notFound();
  c.get('data').addReview(c.get('user')!.id, member.id, clock(c).nowIso);
  return redirect(c, `/admin/members/${member.id}`, '確認済みにしました。次回の要約はここからの変化になります。');
});

adminRoutes.post('/members/:id/disable', async (c) => {
  const member = memberOf(c);
  if (!member) return c.notFound();
  const f = await formOf(c);
  const disabled = f.str('disabled') === '1';
  const users = c.get('users');
  users.updateUser(member.id, { disabled: disabled ? 1 : 0 });
  if (disabled) users.deleteSessionsOf(member.id);
  return redirect(c, `/admin/members/${member.id}`, disabled ? '利用停止にしました。本人はログインできなくなります。' : '利用停止を解除しました。');
});

adminRoutes.post('/members/:id/reset', async (c) => {
  const member = memberOf(c);
  if (!member) return c.notFound();
  const { now, nowIso } = clock(c);
  const token = randomToken();
  c.get('users').createInvite({
    tokenHash: await sha256Hex(token), email: member.email, name: member.name, role: member.role, userId: member.id, createdBy: c.get('user')!.id,
    expiresAt: new Date(now.getTime() + INVITE_DAYS * 86400000).toISOString(),
  }, nowIso);
  return renderMember(c, member, { resetLink: `${originOf(c)}/invite/${token}`, flash: null });
});

adminRoutes.get('/members/:id/export.csv', (c) => {
  const member = memberOf(c);
  if (!member) return c.notFound();
  return csvResponse(c, member);
});

// その人の見込み客を CSV で返す(営業マン本人の書き出しからも使う)
export function csvResponse(c: Ctx, owner: User): Response {
  const body = customersToCsv(c.get('data').allCustomers(owner.id), labelsOf(owner), Boolean(owner.use_close2));
  const filename = `見込み客_${owner.name}_${clock(c).today}.csv`;
  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="customers.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'no-store',
    },
  });
}

// --- 招待 ---

adminRoutes.get('/invites', (c) => {
  return c.html(<InvitesPage user={c.get('user')!} flash={c.get('flash')} invites={c.get('users').listOpenInvites(clock(c).nowIso)} />);
});

adminRoutes.post('/invites', async (c) => {
  const users = c.get('users');
  const user = c.get('user')!;
  const f = await formOf(c);
  const values = { email: f.str('email').toLowerCase(), name: f.str('name'), role: f.str('role') || 'member' };
  const { now, nowIso } = clock(c);
  const problem = !isEmail(values.email) ? 'メールアドレスの形式が正しくありません。'
    : !values.name ? '名前を入れてください。'
    : users.userByEmail(values.email) ? 'このメールアドレスはすでに登録されています。パスワードの再設定は、営業マンの詳細画面から行えます。'
    : null;
  if (problem) {
    return c.html(<InvitesPage user={user} flash={null} invites={users.listOpenInvites(nowIso)} error={problem} values={values} />, 400);
  }
  const role: Role = values.role === 'consultant' ? 'consultant' : 'member';
  const token = randomToken();
  users.createInvite({
    tokenHash: await sha256Hex(token), email: values.email, name: values.name, role, userId: null, createdBy: user.id,
    expiresAt: new Date(now.getTime() + INVITE_DAYS * 86400000).toISOString(),
  }, nowIso);
  const link = `${originOf(c)}/invite/${token}`;
  return c.html(<InvitesPage user={user} flash={null} invites={users.listOpenInvites(nowIso)} link={link} />);
});

adminRoutes.post('/invites/:id/delete', (c) => {
  const id = idParam(c);
  if (id) c.get('users').deleteInvite(id);
  return redirect(c, '/admin/invites', '招待を取り消しました。');
});

// --- CSV 取り込み(本人の /customers/import と共通) ---

const IMPORT_MAX_BYTES = 2 * 1024 * 1024;

export function importPage(c: Ctx, owner: User, action: string, backPath: string, extra: { preview?: ImportPreview | null; error?: string | null } = {}, status: 200 | 400 = 200) {
  const user = c.get('user')!;
  return c.html(<ImportPage user={user} flash={status === 200 ? c.get('flash') : null} action={action} backPath={backPath}
    ownerName={user.id === owner.id ? null : owner.name} labels={labelsOf(owner)} useClose2={Boolean(owner.use_close2)}
    preview={extra.preview} error={extra.error} />, status);
}

// 1回目(file あり)はプレビュー、2回目(confirm=1 と text)で登録する
export async function importHandler(c: Ctx, owner: User, action: string, backPath: string): Promise<Response> {
  const f = await formOf(c);
  const { today, nowIso } = clock(c);
  const labels = labelsOf(owner);
  const fail = (error: string) => importPage(c, owner, action, backPath, { error }, 400);

  if (f.str('confirm') === '1') {
    const text = f.raw('text');
    if (text.length > IMPORT_MAX_BYTES * 2) return fail('ファイルが大きすぎます(2MBまで)。分けて取り込んでください。');
    const { rows, errors } = csvToCustomers(text, labels, today);
    if (rows.length === 0) return fail(errors[0] ?? '取り込める行がありません。');
    const n = c.get('data').createCustomers(owner.id, rows, today, nowIso);
    return redirect(c, backPath, `${n}件を取り込みました。${errors.length > 0 ? `(${errors.length}行は飛ばしました)` : ''}`);
  }

  const file = f.file('file');
  if (!file || file.size === 0) return fail('ファイルを選んでください。');
  if (file.size > IMPORT_MAX_BYTES) return fail('ファイルが大きすぎます(2MBまで)。分けて取り込んでください。');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(await file.arrayBuffer());
  } catch {
    return fail('UTF-8 として読めません。Excel なら「CSV UTF-8(コンマ区切り)」で保存し直してください。');
  }
  const { rows, errors } = csvToCustomers(text, labels, today);
  if (rows.length === 0) return fail(errors[0] ?? '取り込める行がありません。');
  return importPage(c, owner, action, backPath, { preview: { text, rows, errors } });
}

adminRoutes.get('/members/:id/import', (c) => {
  const member = memberOf(c);
  if (!member) return c.notFound();
  return importPage(c, member, `/admin/members/${member.id}/import`, `/admin/members/${member.id}`);
});

adminRoutes.post('/members/:id/import', (c) => {
  const member = memberOf(c);
  if (!member) return c.notFound();
  return importHandler(c, member, `/admin/members/${member.id}/import`, `/admin/members/${member.id}`);
});
