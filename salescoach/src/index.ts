// Worker の入口。静的ファイル(public/)は assets が先に配る。それ以外はすべて組織の Durable Object へ渡す。
import type { Env } from './types.ts';

export { Org } from './org.ts';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const id = env.ORG.idFromName('main');
    return env.ORG.get(id).fetch(request);
  },
} satisfies ExportedHandler<Env>;
