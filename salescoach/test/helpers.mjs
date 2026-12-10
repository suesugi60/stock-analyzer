// テスト用の共通部品。ローカルの wrangler dev を起動して HTTP で話す(ビンゴと同じ方式)。
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', '.bin', 'wrangler');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// persistTo: 保存先のフォルダ(省略すると新しい一時フォルダ)。vars: 追加の環境変数(値 null は渡さない)。
export async function startServer({ persistTo, vars = {} } = {}) {
  const dir = persistTo ?? (await mkdtemp(path.join(tmpdir(), 'salescoach-test-')));
  const port = await freePort();
  const inspectorPort = await freePort();
  const args = [
    'dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(inspectorPort),
    '--persist-to', dir,
  ];
  for (const [k, v] of Object.entries(vars)) {
    if (v !== null && v !== undefined) args.push('--var', `${k}:${v}`);
  }
  const child = spawn(WRANGLER, args, {
    cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', FORCE_COLOR: '0' },
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  let exited = false;
  const exit = new Promise((resolve) => child.on('exit', () => { exited = true; resolve(); }));

  const http = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90000;
  for (;;) {
    if (exited) throw new Error('wrangler dev が終了しました:\n' + log);
    try {
      const res = await fetch(http + '/healthz');
      if (res.status === 200) break;
    } catch { /* まだ起動していない */ }
    if (Date.now() > deadline) throw new Error('wrangler dev が起動しません:\n' + log);
    await sleep(150);
  }

  return {
    http,
    persistTo: dir,
    log: () => log,
    async stop() {
      if (exited) return;
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* すでに終了 */ }
      await Promise.race([exit, sleep(5000)]);
      if (!exited) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 同上 */ } await exit; }
    },
  };
}
