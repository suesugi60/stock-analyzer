// 手元で画面を確かめるためのサーバー。Google の代わりに、にせものの環境(gas-fake.mjs)で Code.gs と同じ中身を動かす。
//   node schedule/test/dev-server.mjs   … http://127.0.0.1:8787/exec を開く(カレンダーには見本の予定が入っている)
// 画面からの呼び出し(google.script.run)は、このサーバーへの通信に置き換える。本物のGoogleカレンダーには一切触らない。
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { loadApp } from './gas-fake.mjs';

const SHIM = `<script>
window.google = { script: { run: (function () {
  function runner(ok, ng) {
    return new Proxy({}, { get: function (_, name) {
      if (name === 'withSuccessHandler') return function (f) { return runner(f, ng); };
      if (name === 'withFailureHandler') return function (f) { return runner(ok, f); };
      return function () {
        fetch('/rpc', { method: 'POST', body: JSON.stringify({ fn: name, args: Array.prototype.slice.call(arguments) }) })
          .then(function (r) { return r.json(); })
          .then(function (j) { if (j.error) { if (ng) ng(new Error(j.error)); } else if (ok) ok(j.value); })
          .catch(function (e) { if (ng) ng(e); });
      };
    } });
  }
  return runner(null, null);
})() } };
</script>`;

/**
 * @param {{now?:number, port?:number}} opt now を渡すと「いま」をその時刻に固定する(テスト用)。渡さなければ実際の時刻。
 */
export async function startDevServer(opt = {}) {
  let app;
  let failRpc = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (opt.now === undefined) app.state.now = Date.now();
    try {
      if (req.method === 'GET' && url.pathname === '/exec') {
        const page = app.open(Object.fromEntries(url.searchParams));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page.html.replace('<head>', '<head><title>' + page.title + '</title><meta name="viewport" content="' + page.meta.viewport + '">' + SHIM));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/rpc') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { fn, args } = JSON.parse(body);
        res.writeHead(200, { 'content-type': 'application/json' });
        if (failRpc) { res.end(JSON.stringify({ error: 'テスト用の通信失敗' })); return; }
        if (!app.publicFunctions().includes(fn)) { res.end(JSON.stringify({ error: 'この関数は外から呼べません: ' + fn })); return; }
        res.end(JSON.stringify({ value: app.run(fn, ...args) ?? null }));
        return;
      }
      res.writeHead(404); res.end('not found');
    } catch (err) {
      res.writeHead(500); res.end(String(err && err.stack));
    }
  });
  await new Promise((r) => server.listen(opt.port || 0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/exec`;
  app = loadApp({ now: opt.now ?? Date.now(), url: base });
  return {
    url: base, app, setRpcFailure: (v) => { failRpc = v; },
    // 開いたままのページがつないでいる回線が残っていても、待たずに閉じる
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const srv = await startDevServer({ port: 8787 });
  // 見本の予定: 明日と明後日に1件ずつ
  const day = 24 * 3600000;
  const midnight = Math.floor((Date.now() + 9 * 3600000) / day) * day - 9 * 3600000; // 日本時間の今日 0:00
  srv.app.addEvent({ title: '定例ミーティング', s: midnight + day + 10 * 3600000, e: midnight + day + 11 * 3600000 });
  srv.app.addEvent({ title: '撮影', s: midnight + 2 * day + 13 * 3600000, e: midnight + 2 * day + 15 * 3600000 });
  console.log('管理ページ(初回): ' + srv.url);
}
