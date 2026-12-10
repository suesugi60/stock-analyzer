// コンサルの画面(/admin 配下)。役割の確認は app.tsx のミドルウェアで済んでいる。
import { Hono } from 'hono';
import type { AppEnv } from '../app.tsx';
import { INVITE_DAYS, randomToken, sha256Hex } from '../auth.ts';
import type { Role } from '../types.ts';
import { clock, formOf, idParam, isEmail, originOf, redirect } from '../web.ts';
import { InvitesPage, MembersPage } from '../views/admin.tsx';

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.get('/', (c) => {
  return c.html(<MembersPage user={c.get('user')!} flash={c.get('flash')} members={c.get('users').listMembers()} />);
});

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
