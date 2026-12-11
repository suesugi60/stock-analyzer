// 組織(Durable Object)。Hono アプリを内部で動かし、SQLite を直接読み書きする。
import { DurableObject } from 'cloudflare:workers';
import { Store } from './store.ts';
import { createApp } from './app.tsx';
import type { Env } from './types.ts';

export class Org extends DurableObject<Env> {
  private readonly app: ReturnType<typeof createApp>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const store = new Store(ctx.storage);
    const fakeNow = env.FAKE_NOW ? new Date(env.FAKE_NOW) : null;
    this.app = createApp(store, {
      now: () => (fakeNow ? new Date(fakeNow.getTime()) : new Date()),
      recoveryKey: env.RECOVERY_KEY || undefined,
    });
  }

  override async fetch(request: Request): Promise<Response> {
    return this.app.fetch(request);
  }
}
