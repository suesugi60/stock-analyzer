// 営業マンの画面。役割の確認は app.tsx のミドルウェアで済んでいる。
import { Hono } from 'hono';
import type { AppEnv } from '../app.tsx';
import { Layout } from '../views/layout.tsx';

export const memberRoutes = new Hono<AppEnv>();

memberRoutes.get('/', (c) => {
  const user = c.get('user')!;
  return c.html(
    <Layout title="ダッシュボード" user={user} flash={c.get('flash')} path="/">
      <p class="muted">準備中</p>
    </Layout>,
  );
});
