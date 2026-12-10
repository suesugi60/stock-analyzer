// Hono アプリ。ミドルウェア(セッション、CSRF、役割の確認、フラッシュ)と各ルートをここで結合する。
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import { sha256Hex } from './auth.ts';
import { DataRepo } from './repo/data.ts';
import { UsersRepo } from './repo/users.ts';
import { authRoutes } from './routes/auth.tsx';
import { adminRoutes } from './routes/admin.tsx';
import { memberRoutes } from './routes/member.tsx';
import type { Store } from './store.ts';
import type { User } from './types.ts';
import { Layout } from './views/layout.tsx';
import { clearSessionCookie, clock, readFlash, redirect, sessionExpiry, sessionToken, setSessionCookie } from './web.ts';

export type Deps = {
  now: () => Date;
  recoveryKey?: string;
};

export type Vars = {
  user: User | null;
  store: Store;
  users: UsersRepo;
  data: DataRepo;
  deps: Deps;
  flash: string | null;
};

export type AppEnv = { Variables: Vars };

// ログインしていなくても開ける URL
const PUBLIC_PREFIXES = ['/healthz', '/login', '/logout', '/setup', '/invite', '/recovery'];

function isPublic(path: string): boolean {
  return PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(p + '/'));
}

export function createApp(store: Store, deps: Deps) {
  const app = new Hono<AppEnv>();
  const users = new UsersRepo(store);
  const data = new DataRepo(store);

  app.use('*', async (c, next) => {
    c.set('store', store);
    c.set('deps', deps);
    c.set('users', users);
    c.set('data', data);
    c.set('user', null);
    c.set('flash', null);
    await next();
  });

  app.get('/healthz', (c) => c.text('ok'));

  // フォーム送信は同じオリジンからだけ受け付ける
  app.use('*', csrf());

  // セッションの読み込み(期限が近ければ延長)
  app.use('*', async (c, next) => {
    const token = sessionToken(c);
    if (token) {
      const { now, nowIso } = clock(c);
      const hash = await sha256Hex(token);
      const found = users.sessionUser(hash, nowIso);
      if (found) {
        c.set('user', found.user);
        const soon = new Date(now.getTime() + 29 * 86400000).toISOString();
        if (found.expires_at < soon) {
          users.touchSession(hash, sessionExpiry(now));
          setSessionCookie(c, token);
        }
      } else {
        clearSessionCookie(c);
      }
    }
    c.set('flash', readFlash(c));
    await next();
  });

  // 役割の確認: /admin はコンサルだけ、それ以外の画面は営業マンだけ
  app.use('*', async (c, next) => {
    const path = c.req.path;
    if (isPublic(path)) return next();
    const user = c.get('user');
    if (!user) return redirect(c, '/login');
    const isAdmin = path === '/admin' || path.startsWith('/admin/');
    if (isAdmin && user.role !== 'consultant') return redirect(c, '/');
    if (!isAdmin && user.role !== 'member') return redirect(c, '/admin');
    return next();
  });

  app.notFound((c) => c.html(
    <Layout title="ページが見つかりません" user={c.get('user') ?? null}>
      <p>URL が間違っているか、見る権限がありません。</p>
      <a class="btn ghost" href="/">トップへ</a>
    </Layout>,
    404,
  ));

  app.onError((err, c) => {
    // CSRF の拒否(403)などはそのまま返す
    if (err instanceof HTTPException) return err.getResponse();
    console.error('[ERROR]', err);
    return c.html(
      <Layout title="エラーが起きました" user={c.get('user') ?? null}>
        <p>もう一度やり直してください。続くときはコンサルに知らせてください。</p>
      </Layout>,
      500,
    );
  });

  app.route('/', authRoutes);
  app.route('/admin', adminRoutes);
  app.route('/', memberRoutes);

  return app;
}
