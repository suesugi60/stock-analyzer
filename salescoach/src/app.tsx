// Hono アプリ。ミドルウェアと各ルートをここで結合する。
import { Hono } from 'hono';
import type { Store } from './store.ts';
import type { User } from './types.ts';

export type Deps = {
  now: () => Date;
  recoveryKey?: string;
};

export type Vars = {
  user: User | null;
  store: Store;
  deps: Deps;
  flash: string | null;
};

export type AppEnv = { Variables: Vars };

export function createApp(store: Store, deps: Deps) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    c.set('store', store);
    c.set('deps', deps);
    c.set('user', null);
    c.set('flash', null);
    await next();
  });

  app.get('/healthz', (c) => c.text('ok'));

  return app;
}
