// 初期設定、ログイン、ログアウト、招待の受け取り、パスワード再設定、非常用の復旧。
import { Hono } from 'hono';
import type { AppEnv } from '../app.tsx';
import { PASSWORD_MIN, hashPassword, randomToken, sha256Hex, timingSafeEqual, verifyPassword } from '../auth.ts';
import { INDUSTRIES } from '../labels.ts';
import type { Industry, Invite, User } from '../types.ts';
import { clearSessionCookie, clock, formOf, homeOf, isEmail, redirect, sessionExpiry, sessionToken, setSessionCookie, type Ctx } from '../web.ts';
import { InviteInvalidPage, InvitePage, LoginPage, RecoveryPage, ResetPage, SetupPage } from '../views/auth.tsx';

export const authRoutes = new Hono<AppEnv>();

const LOCK_MESSAGE = 'ログインに続けて失敗したため、しばらく待ってから(約5分後に)もう一度お試しください。';

// パスワードの形式を確かめる。問題なければ null、あれば文言
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN) return `パスワードは${PASSWORD_MIN}文字以上にしてください。`;
  if (password !== confirm) return 'パスワード(確認)が一致しません。';
  return null;
}

// セッションを作って Cookie を返す
export async function login(c: Ctx, user: User): Promise<void> {
  const { now, nowIso } = clock(c);
  const token = randomToken();
  const users = c.get('users');
  users.createSession(user.id, await sha256Hex(token), sessionExpiry(now), nowIso);
  users.updateUser(user.id, { last_login_at: nowIso });
  users.purgeExpiredSessions(nowIso);
  setSessionCookie(c, token);
}

authRoutes.get('/setup', (c) => {
  if (c.get('users').countUsers() > 0) return c.notFound();
  return c.html(<SetupPage />);
});

authRoutes.post('/setup', async (c) => {
  const users = c.get('users');
  if (users.countUsers() > 0) return c.notFound();
  const f = await formOf(c);
  const values = { name: f.str('name'), email: f.str('email').toLowerCase() };
  const problem = !values.name ? '名前を入れてください。'
    : !isEmail(values.email) ? 'メールアドレスの形式が正しくありません。'
    : passwordProblem(f.str('password'), f.str('confirm'));
  if (problem) return c.html(<SetupPage error={problem} values={values} />, 400);
  const user = users.createUser({
    email: values.email, name: values.name, role: 'consultant', password_hash: await hashPassword(f.str('password')), industry: 'other',
  }, clock(c).nowIso);
  await login(c, user);
  return redirect(c, '/admin', 'コンサルのアカウントを作りました。次は「招待」から営業マンを招待してください。');
});

authRoutes.get('/login', (c) => {
  const user = c.get('user');
  if (user) return redirect(c, homeOf(user));
  return c.html(<LoginPage noUsers={c.get('users').countUsers() === 0} flash={c.get('flash')} />);
});

authRoutes.post('/login', async (c) => {
  const users = c.get('users');
  const f = await formOf(c);
  const email = f.str('email').toLowerCase();
  const password = f.str('password');
  const { now, nowIso } = clock(c);
  const noUsers = users.countUsers() === 0;
  const key = 'email:' + email;
  const fail = (error: string, status: 401 | 429) => c.html(<LoginPage error={error} values={{ email }} noUsers={noUsers} />, status);

  if (users.lockedUntil(key, nowIso)) return fail(LOCK_MESSAGE, 429);
  const user = users.userByEmail(email);
  const ok = user !== null && (await verifyPassword(password, user.password_hash));
  if (!ok) {
    const until = users.recordLoginFail(key, now);
    return fail(until ? LOCK_MESSAGE : 'メールアドレスまたはパスワードが違います。', until ? 429 : 401);
  }
  if (user.disabled) return fail('このアカウントは利用停止中です。コンサルに確認してください。', 401);
  users.clearLoginFail(key);
  await login(c, user);
  return redirect(c, homeOf(user));
});

authRoutes.post('/logout', async (c) => {
  const token = sessionToken(c);
  if (token) c.get('users').deleteSession(await sha256Hex(token));
  clearSessionCookie(c);
  return redirect(c, '/login', 'ログアウトしました。');
});

// 招待・再設定のトークンから、まだ使える invite を得る
async function openInvite(c: Ctx, token: string): Promise<Invite | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const inv = c.get('users').inviteByHash(await sha256Hex(token));
  if (!inv || inv.accepted_at || inv.expires_at <= clock(c).nowIso) return null;
  return inv;
}

authRoutes.get('/invite/:token', async (c) => {
  const token = c.req.param('token');
  const inv = await openInvite(c, token);
  if (!inv) return c.html(<InviteInvalidPage />, 410);
  return c.html(inv.user_id ? <ResetPage invite={inv} token={token} /> : <InvitePage invite={inv} token={token} />);
});

authRoutes.post('/invite/:token', async (c) => {
  const token = c.req.param('token');
  const inv = await openInvite(c, token);
  if (!inv) return c.html(<InviteInvalidPage />, 410);
  const users = c.get('users');
  const f = await formOf(c);
  const { nowIso } = clock(c);
  const pw = passwordProblem(f.str('password'), f.str('confirm'));

  if (inv.user_id) {
    const target = users.userById(inv.user_id);
    if (!target) return c.html(<InviteInvalidPage />, 410);
    if (pw) return c.html(<ResetPage invite={inv} token={token} error={pw} />, 400);
    users.updateUser(target.id, { password_hash: await hashPassword(f.str('password')) });
    users.deleteSessionsOf(target.id);
    users.acceptInvite(inv.id, nowIso);
    if (target.disabled) return redirect(c, '/login', 'パスワードを変更しました。利用停止中のため、解除後にログインできます。');
    await login(c, users.userById(target.id)!);
    return redirect(c, homeOf(target), 'パスワードを変更しました。');
  }

  const values = { name: f.str('name'), industry: f.str('industry') || 'insurance' };
  const industry = INDUSTRIES.some((i) => i.key === values.industry) ? (values.industry as Industry) : 'insurance';
  const problem = !values.name ? '名前を入れてください。'
    : users.userByEmail(inv.email) ? 'このメールアドレスはすでに登録されています。ログインしてください。'
    : pw;
  if (problem) return c.html(<InvitePage invite={inv} token={token} error={problem} values={values} />, 400);
  const user = users.createUser({
    email: inv.email, name: values.name, role: inv.role, password_hash: await hashPassword(f.str('password')), industry,
  }, nowIso);
  // 「その他」の業種は2段階目の契約を使わない
  if (industry === 'other') users.updateUser(user.id, { use_close2: 0 });
  users.acceptInvite(inv.id, nowIso);
  await login(c, user);
  return redirect(c, homeOf(user), user.role === 'member'
    ? 'ようこそ。まず「目標」で今月の目標を入れ、「見込み客」に会った人を登録しましょう。'
    : 'コンサルとして登録しました。');
});

// 非常用: RECOVERY_KEY が設定されているときだけ
function recoveryAllowed(c: Ctx, key: string): boolean {
  const expected = c.get('deps').recoveryKey;
  return Boolean(expected && key && timingSafeEqual(expected, key));
}

authRoutes.get('/recovery', (c) => {
  const key = c.req.query('key') ?? '';
  if (!recoveryAllowed(c, key)) return c.notFound();
  return c.html(<RecoveryPage recoveryKey={key} />);
});

authRoutes.post('/recovery', async (c) => {
  const f = await formOf(c);
  const key = f.str('key');
  if (!recoveryAllowed(c, key)) return c.notFound();
  const users = c.get('users');
  const email = f.str('email').toLowerCase();
  const user = users.userByEmail(email);
  const problem = !user || user.role !== 'consultant' ? 'そのメールアドレスのコンサルが見つかりません。' : passwordProblem(f.str('password'), f.str('confirm'));
  if (problem || !user) return c.html(<RecoveryPage recoveryKey={key} error={problem} values={{ email }} />, 400);
  users.updateUser(user.id, { password_hash: await hashPassword(f.str('password')), disabled: 0 });
  users.deleteSessionsOf(user.id);
  users.clearLoginFail('email:' + email);
  return redirect(c, '/login', 'パスワードを付け直しました。新しいパスワードでログインしてください。');
});
